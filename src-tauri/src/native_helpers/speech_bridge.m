#import <AVFoundation/AVFoundation.h>
#import <Foundation/Foundation.h>
#import <Speech/Speech.h>
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>

// Local speech recognition bridge for Adaptive Surface.
//
// Design notes (mirrors eventkit_bridge.m conventions):
// - All exported functions return heap-allocated C strings (JSON) or booleans,
//   with a `char **errorOut` channel. Callers free strings with
//   `adaptive_speech_free`.
// - Recognition events (partials, errors, ended) are queued internally and
//   drained by the Rust side via `adaptive_speech_poll_events_json`. Polling
//   was chosen over FFI callbacks so the bridge has no cross-language
//   callback lifetime requirements.
// - Segment finalization is driven by the TypeScript layer: it commits a
//   stable partial as final, then calls `adaptive_speech_reset_segment` to
//   start a fresh recognition request while the audio engine keeps running.
// - A generation counter guards against stale task callbacks after
//   reset/stop: events from an old generation are discarded.

static NSObject *ASSpeechLockObject(void) {
  static NSObject *lock = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    lock = [[NSObject alloc] init];
  });
  return lock;
}

static NSMutableArray<NSDictionary *> *ASSpeechEventQueue(void) {
  static NSMutableArray<NSDictionary *> *queue = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    queue = [NSMutableArray array];
  });
  return queue;
}

static SFSpeechRecognizer *gSpeechRecognizer = nil;
static SFSpeechAudioBufferRecognitionRequest *gSpeechRequest = nil;
static SFSpeechRecognitionTask *gSpeechTask = nil;
static AVAudioEngine *gSpeechEngine = nil;
static BOOL gSpeechActive = NO;
static BOOL gSpeechPreferOnDevice = YES;
static BOOL gSpeechOnDeviceActive = NO;
static NSString *gSpeechLocaleIdentifier = nil;
static NSUInteger gSpeechGeneration = 0;

static char *ASSpeechCopyCString(NSString *value) {
  if (value == nil) {
    value = @"";
  }
  const char *utf8 = [value UTF8String];
  if (utf8 == NULL) {
    utf8 = "";
  }
  char *copy = malloc(strlen(utf8) + 1);
  if (copy != NULL) {
    strcpy(copy, utf8);
  }
  return copy;
}

static char *ASSpeechCopyJSON(id object, char **errorOut) {
  NSError *error = nil;
  NSData *data = [NSJSONSerialization dataWithJSONObject:object options:0 error:&error];
  if (data == nil) {
    if (errorOut != NULL) {
      *errorOut = ASSpeechCopyCString([NSString stringWithFormat:@"adapter: failed to encode speech JSON: %@", error.localizedDescription]);
    }
    return NULL;
  }
  NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
  return ASSpeechCopyCString(json);
}

static void ASSpeechEnqueueEvent(NSDictionary *event) {
  @synchronized(ASSpeechLockObject()) {
    NSMutableArray<NSDictionary *> *queue = ASSpeechEventQueue();
    [queue addObject:event];
    // Bound the queue so a stalled poller cannot grow memory without limit.
    while (queue.count > 256) {
      [queue removeObjectAtIndex:0];
    }
  }
}

static NSString *ASSpeechAuthName(SFSpeechRecognizerAuthorizationStatus status) {
  switch (status) {
    case SFSpeechRecognizerAuthorizationStatusNotDetermined:
      return @"not_determined";
    case SFSpeechRecognizerAuthorizationStatusDenied:
      return @"denied";
    case SFSpeechRecognizerAuthorizationStatusRestricted:
      return @"restricted";
    case SFSpeechRecognizerAuthorizationStatusAuthorized:
      return @"authorized";
    default:
      return [NSString stringWithFormat:@"unknown_%ld", (long)status];
  }
}

static NSString *ASSpeechMicAuthName(AVAuthorizationStatus status) {
  switch (status) {
    case AVAuthorizationStatusNotDetermined:
      return @"not_determined";
    case AVAuthorizationStatusDenied:
      return @"denied";
    case AVAuthorizationStatusRestricted:
      return @"restricted";
    case AVAuthorizationStatusAuthorized:
      return @"authorized";
    default:
      return [NSString stringWithFormat:@"unknown_%ld", (long)status];
  }
}

static bool ASSpeechEnsureSpeechAuthorization(char **errorOut) {
  SFSpeechRecognizerAuthorizationStatus status = [SFSpeechRecognizer authorizationStatus];

  if (status == SFSpeechRecognizerAuthorizationStatusNotDetermined) {
    __block SFSpeechRecognizerAuthorizationStatus resolved = status;
    dispatch_semaphore_t semaphore = dispatch_semaphore_create(0);
    [SFSpeechRecognizer requestAuthorization:^(SFSpeechRecognizerAuthorizationStatus requested) {
      resolved = requested;
      dispatch_semaphore_signal(semaphore);
    }];
    dispatch_time_t timeout = dispatch_time(DISPATCH_TIME_NOW, 60 * NSEC_PER_SEC);
    if (dispatch_semaphore_wait(semaphore, timeout) != 0) {
      if (errorOut != NULL) {
        *errorOut = ASSpeechCopyCString(@"timeout: Speech recognition permission request timed out before macOS returned a decision.");
      }
      return false;
    }
    status = resolved;
  }

  if (status != SFSpeechRecognizerAuthorizationStatusAuthorized) {
    if (errorOut != NULL) {
      *errorOut = ASSpeechCopyCString([NSString stringWithFormat:@"permission: Speech recognition is not authorized for Adaptive Surface. status=%@.", ASSpeechAuthName(status)]);
    }
    return false;
  }

  return true;
}

static bool ASSpeechEnsureMicrophoneAuthorization(char **errorOut) {
  AVAuthorizationStatus status = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];

  if (status == AVAuthorizationStatusNotDetermined) {
    __block BOOL granted = NO;
    dispatch_semaphore_t semaphore = dispatch_semaphore_create(0);
    [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio
                             completionHandler:^(BOOL didGrant) {
                               granted = didGrant;
                               dispatch_semaphore_signal(semaphore);
                             }];
    dispatch_time_t timeout = dispatch_time(DISPATCH_TIME_NOW, 60 * NSEC_PER_SEC);
    if (dispatch_semaphore_wait(semaphore, timeout) != 0) {
      if (errorOut != NULL) {
        *errorOut = ASSpeechCopyCString(@"timeout: Microphone permission request timed out before macOS returned a decision.");
      }
      return false;
    }
    status = granted ? AVAuthorizationStatusAuthorized : [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
  }

  if (status != AVAuthorizationStatusAuthorized) {
    if (errorOut != NULL) {
      *errorOut = ASSpeechCopyCString([NSString stringWithFormat:@"permission: Microphone access is not authorized for Adaptive Surface. status=%@.", ASSpeechMicAuthName(status)]);
    }
    return false;
  }

  return true;
}

// Must be called while holding the lock. Starts a new recognition
// request + task for the current generation.
static void ASSpeechBeginRecognitionLocked(void) {
  SFSpeechAudioBufferRecognitionRequest *request = [[SFSpeechAudioBufferRecognitionRequest alloc] init];
  request.shouldReportPartialResults = YES;
  request.taskHint = SFSpeechRecognitionTaskHintDictation;

  gSpeechOnDeviceActive = NO;
  if (gSpeechPreferOnDevice && [gSpeechRecognizer respondsToSelector:@selector(supportsOnDeviceRecognition)] && gSpeechRecognizer.supportsOnDeviceRecognition) {
    if ([request respondsToSelector:@selector(setRequiresOnDeviceRecognition:)]) {
      request.requiresOnDeviceRecognition = YES;
      gSpeechOnDeviceActive = YES;
    }
  }
  if ([request respondsToSelector:@selector(setAddsPunctuation:)]) {
    request.addsPunctuation = YES;
  }

  gSpeechRequest = request;
  NSUInteger generation = gSpeechGeneration;

  gSpeechTask = [gSpeechRecognizer recognitionTaskWithRequest:request
                                                resultHandler:^(SFSpeechRecognitionResult *result, NSError *error) {
    BOOL isCurrent = NO;
    BOOL isActive = NO;
    @synchronized(ASSpeechLockObject()) {
      isCurrent = (generation == gSpeechGeneration);
      isActive = gSpeechActive;
    }
    if (!isCurrent || !isActive) {
      return;
    }

    if (result != nil) {
      NSString *text = result.bestTranscription.formattedString ?: @"";
      ASSpeechEnqueueEvent(@{
        @"type": result.isFinal ? @"final" : @"partial",
        @"text": text,
      });

      if (result.isFinal) {
        // The system ended this recognition segment (for example the task
        // duration limit). Keep continuous dictation alive by starting a
        // fresh request on the still-running audio engine.
        @synchronized(ASSpeechLockObject()) {
          if (gSpeechActive && generation == gSpeechGeneration) {
            gSpeechGeneration += 1;
            ASSpeechBeginRecognitionLocked();
          }
        }
      }
      return;
    }

    if (error != nil) {
      ASSpeechEnqueueEvent(@{
        @"type": @"error",
        @"message": [NSString stringWithFormat:@"Speech recognition stopped: %@", error.localizedDescription ?: @"unknown error"],
      });
    }
  }];
}

static NSDictionary *ASSpeechStatusDictionary(void) {
  SFSpeechRecognizer *recognizer = gSpeechRecognizer;
  if (recognizer == nil) {
    NSString *localeId = gSpeechLocaleIdentifier ?: @"en-US";
    recognizer = [[SFSpeechRecognizer alloc] initWithLocale:[NSLocale localeWithLocaleIdentifier:localeId]];
  }

  BOOL available = recognizer != nil && recognizer.isAvailable;
  BOOL onDeviceSupported = recognizer != nil
    && [recognizer respondsToSelector:@selector(supportsOnDeviceRecognition)]
    && recognizer.supportsOnDeviceRecognition;

  return @{
    @"provider": @"sfspeech",
    @"active": @(gSpeechActive),
    @"available": @(available),
    @"onDeviceSupported": @(onDeviceSupported),
    @"onDeviceActive": @(gSpeechOnDeviceActive),
    @"speechAuthStatus": ASSpeechAuthName([SFSpeechRecognizer authorizationStatus]),
    @"microphoneAuthStatus": ASSpeechMicAuthName([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio]),
    @"localeIdentifier": gSpeechLocaleIdentifier ?: @"en-US",
  };
}

char *adaptive_speech_status_json(char **errorOut) {
  @autoreleasepool {
    @synchronized(ASSpeechLockObject()) {
      return ASSpeechCopyJSON(ASSpeechStatusDictionary(), errorOut);
    }
  }
}

char *adaptive_speech_start_json(const char *localeIdentifier, bool preferOnDevice, char **errorOut) {
  @autoreleasepool {
    // Permission requests block on system prompts, so they run outside the
    // state lock. Both are in-process requests, which is required for macOS
    // to attribute the permission to Adaptive Surface itself.
    if (!ASSpeechEnsureSpeechAuthorization(errorOut)) {
      return NULL;
    }
    if (!ASSpeechEnsureMicrophoneAuthorization(errorOut)) {
      return NULL;
    }

    @synchronized(ASSpeechLockObject()) {
      if (gSpeechActive) {
        return ASSpeechCopyJSON(ASSpeechStatusDictionary(), errorOut);
      }

      // Drop stale events from the previous session so the new poller never
      // sees an old "ended" or a committed partial as fresh input.
      [ASSpeechEventQueue() removeAllObjects];

      NSString *localeId = @"en-US";
      if (localeIdentifier != NULL && strlen(localeIdentifier) > 0) {
        localeId = [NSString stringWithUTF8String:localeIdentifier] ?: @"en-US";
      }

      gSpeechLocaleIdentifier = localeId;
      gSpeechPreferOnDevice = preferOnDevice;
      gSpeechRecognizer = [[SFSpeechRecognizer alloc] initWithLocale:[NSLocale localeWithLocaleIdentifier:localeId]];

      if (gSpeechRecognizer == nil) {
        if (errorOut != NULL) {
          *errorOut = ASSpeechCopyCString([NSString stringWithFormat:@"adapter: Speech recognizer could not be created for locale %@.", localeId]);
        }
        return NULL;
      }

      gSpeechEngine = [[AVAudioEngine alloc] init];
      AVAudioInputNode *inputNode = gSpeechEngine.inputNode;
      AVAudioFormat *format = [inputNode outputFormatForBus:0];

      if (format.sampleRate <= 0 || format.channelCount == 0) {
        gSpeechEngine = nil;
        gSpeechRecognizer = nil;
        if (errorOut != NULL) {
          *errorOut = ASSpeechCopyCString(@"adapter: No usable microphone input device was found.");
        }
        return NULL;
      }

      [inputNode installTapOnBus:0
                      bufferSize:4096
                          format:format
                           block:^(AVAudioPCMBuffer *buffer, AVAudioTime *when) {
        SFSpeechAudioBufferRecognitionRequest *request = nil;
        @synchronized(ASSpeechLockObject()) {
          request = gSpeechRequest;
        }
        if (request != nil) {
          [request appendAudioPCMBuffer:buffer];
        }
      }];

      [gSpeechEngine prepare];
      NSError *engineError = nil;
      if (![gSpeechEngine startAndReturnError:&engineError]) {
        [inputNode removeTapOnBus:0];
        gSpeechEngine = nil;
        gSpeechRecognizer = nil;
        if (errorOut != NULL) {
          *errorOut = ASSpeechCopyCString([NSString stringWithFormat:@"adapter: Audio engine failed to start: %@", engineError.localizedDescription ?: @"unknown error"]);
        }
        return NULL;
      }

      gSpeechGeneration += 1;
      gSpeechActive = YES;
      ASSpeechBeginRecognitionLocked();

      return ASSpeechCopyJSON(ASSpeechStatusDictionary(), errorOut);
    }
  }
}

bool adaptive_speech_reset_segment(char **errorOut) {
  @autoreleasepool {
    @synchronized(ASSpeechLockObject()) {
      if (!gSpeechActive) {
        if (errorOut != NULL) {
          *errorOut = ASSpeechCopyCString(@"adapter: Dictation is not active, so there is no segment to reset.");
        }
        return false;
      }

      gSpeechGeneration += 1;
      SFSpeechRecognitionTask *oldTask = gSpeechTask;
      SFSpeechAudioBufferRecognitionRequest *oldRequest = gSpeechRequest;
      gSpeechTask = nil;
      gSpeechRequest = nil;

      [oldRequest endAudio];
      [oldTask cancel];

      ASSpeechBeginRecognitionLocked();
      return true;
    }
  }
}

bool adaptive_speech_stop(char **errorOut) {
  @autoreleasepool {
    @synchronized(ASSpeechLockObject()) {
      if (!gSpeechActive) {
        return true;
      }

      gSpeechGeneration += 1;
      gSpeechActive = NO;
      gSpeechOnDeviceActive = NO;

      SFSpeechRecognitionTask *task = gSpeechTask;
      SFSpeechAudioBufferRecognitionRequest *request = gSpeechRequest;
      AVAudioEngine *engine = gSpeechEngine;
      gSpeechTask = nil;
      gSpeechRequest = nil;
      gSpeechEngine = nil;
      gSpeechRecognizer = nil;

      [request endAudio];
      [task cancel];

      if (engine != nil) {
        [engine.inputNode removeTapOnBus:0];
        [engine stop];
      }

      ASSpeechEnqueueEvent(@{ @"type": @"ended" });
      return true;
    }
  }
}

char *adaptive_speech_poll_events_json(char **errorOut) {
  @autoreleasepool {
    NSArray<NSDictionary *> *drained = nil;
    @synchronized(ASSpeechLockObject()) {
      NSMutableArray<NSDictionary *> *queue = ASSpeechEventQueue();
      drained = [queue copy];
      [queue removeAllObjects];
    }
    return ASSpeechCopyJSON(drained ?: @[], errorOut);
  }
}

void adaptive_speech_free(char *value) {
  if (value != NULL) {
    free(value);
  }
}
