#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>
#import <Vision/Vision.h>
#import <CoreGraphics/CoreGraphics.h>
#include <stdlib.h>
#include <string.h>

static char *ASVisionCopyCString(NSString *value) {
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

static char *ASVisionCopyJSON(id object, char **errorOut) {
  NSError *error = nil;
  NSData *data = [NSJSONSerialization dataWithJSONObject:object options:0 error:&error];
  if (data == nil) {
    if (errorOut != NULL) {
      *errorOut = ASVisionCopyCString([NSString stringWithFormat:@"adapter: failed to encode Vision OCR JSON: %@", error.localizedDescription]);
    }
    return NULL;
  }
  NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
  return ASVisionCopyCString(json);
}

static NSString *ASVisionRecognizeImage(CGImageRef image, CGImagePropertyOrientation orientation, NSError **errorOut) {
  VNRecognizeTextRequest *request = [[VNRecognizeTextRequest alloc] init];
  request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
  request.usesLanguageCorrection = YES;
  if ([request respondsToSelector:@selector(setAutomaticallyDetectsLanguage:)]) {
    request.automaticallyDetectsLanguage = YES;
  }

  VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:image orientation:orientation options:@{}];
  NSError *error = nil;
  if (![handler performRequests:@[request] error:&error]) {
    if (errorOut != NULL) {
      *errorOut = error;
    }
    return nil;
  }

  NSArray<VNRecognizedTextObservation *> *observations = request.results ?: @[];
  observations = [observations sortedArrayUsingComparator:^NSComparisonResult(VNRecognizedTextObservation *left, VNRecognizedTextObservation *right) {
    CGFloat rowDistance = fabs(CGRectGetMidY(left.boundingBox) - CGRectGetMidY(right.boundingBox));
    if (rowDistance > 0.018) {
      return CGRectGetMidY(left.boundingBox) > CGRectGetMidY(right.boundingBox)
        ? NSOrderedAscending
        : NSOrderedDescending;
    }
    if (CGRectGetMinX(left.boundingBox) < CGRectGetMinX(right.boundingBox)) {
      return NSOrderedAscending;
    }
    if (CGRectGetMinX(left.boundingBox) > CGRectGetMinX(right.boundingBox)) {
      return NSOrderedDescending;
    }
    return NSOrderedSame;
  }];

  NSMutableArray<NSString *> *lines = [NSMutableArray array];
  for (VNRecognizedTextObservation *observation in observations) {
    VNRecognizedText *candidate = [[observation topCandidates:1] firstObject];
    if (candidate.string.length > 0) {
      [lines addObject:candidate.string];
    }
  }
  return [lines componentsJoinedByString:@"\n"];
}

static CGImageRef ASVisionCreatePDFPageImage(CGPDFPageRef page) {
  CGRect bounds = CGPDFPageGetBoxRect(page, kCGPDFMediaBox);
  if (CGRectIsEmpty(bounds) || bounds.size.width <= 0 || bounds.size.height <= 0) {
    return NULL;
  }

  const CGFloat targetLongEdge = 2800.0;
  CGFloat scale = targetLongEdge / MAX(bounds.size.width, bounds.size.height);
  scale = MIN(MAX(scale, 1.0), 4.0);
  size_t width = (size_t)ceil(bounds.size.width * scale);
  size_t height = (size_t)ceil(bounds.size.height * scale);
  if (width == 0 || height == 0 || width > 8192 || height > 8192) {
    return NULL;
  }

  CGColorSpaceRef colorSpace = CGColorSpaceCreateDeviceRGB();
  CGContextRef context = CGBitmapContextCreate(NULL, width, height, 8, 0, colorSpace, (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
  CGColorSpaceRelease(colorSpace);
  if (context == NULL) {
    return NULL;
  }

  CGContextSetRGBFillColor(context, 1.0, 1.0, 1.0, 1.0);
  CGContextFillRect(context, CGRectMake(0, 0, width, height));
  CGContextSaveGState(context);
  CGContextTranslateCTM(context, 0, height);
  CGContextScaleCTM(context, scale, -scale);
  CGContextTranslateCTM(context, -bounds.origin.x, -bounds.origin.y);
  CGContextDrawPDFPage(context, page);
  CGContextRestoreGState(context);

  CGImageRef image = CGBitmapContextCreateImage(context);
  CGContextRelease(context);
  return image;
}

static BOOL ASVisionAppendPDFPages(NSURL *url, NSUInteger maxPages, NSMutableArray *pages, NSMutableArray *warnings, char **errorOut) {
  CGPDFDocumentRef document = CGPDFDocumentCreateWithURL((__bridge CFURLRef)url);
  if (document == NULL) {
    if (errorOut != NULL) {
      *errorOut = ASVisionCopyCString(@"adapter: CoreGraphics could not open the PDF for Vision OCR.");
    }
    return NO;
  }

  size_t totalPages = CGPDFDocumentGetNumberOfPages(document);
  size_t selectedPages = MIN(totalPages, maxPages);
  for (size_t index = 1; index <= selectedPages; index += 1) {
    @autoreleasepool {
      CGPDFPageRef page = CGPDFDocumentGetPage(document, index);
      CGImageRef image = page == NULL ? NULL : ASVisionCreatePDFPageImage(page);
      if (image == NULL) {
        CGPDFDocumentRelease(document);
        if (errorOut != NULL) {
          *errorOut = ASVisionCopyCString([NSString stringWithFormat:@"adapter: could not render PDF page %zu for Vision OCR.", index]);
        }
        return NO;
      }
      NSError *error = nil;
      NSString *text = ASVisionRecognizeImage(image, kCGImagePropertyOrientationUp, &error);
      CGImageRelease(image);
      if (text == nil) {
        CGPDFDocumentRelease(document);
        if (errorOut != NULL) {
          *errorOut = ASVisionCopyCString([NSString stringWithFormat:@"adapter: Vision OCR failed on PDF page %zu: %@", index, error.localizedDescription]);
        }
        return NO;
      }
      [pages addObject:@{ @"pageNumber": @(index), @"text": text }];
    }
  }

  if (totalPages > selectedPages) {
    [warnings addObject:[NSString stringWithFormat:@"PDF was limited to %zu of %zu pages.", selectedPages, totalPages]];
  }
  CGPDFDocumentRelease(document);
  return YES;
}

static BOOL ASVisionAppendImagePage(NSURL *url, NSMutableArray *pages, char **errorOut) {
  CGImageSourceRef source = CGImageSourceCreateWithURL((__bridge CFURLRef)url, NULL);
  if (source == NULL) {
    if (errorOut != NULL) {
      *errorOut = ASVisionCopyCString(@"adapter: ImageIO could not open the image for Vision OCR.");
    }
    return NO;
  }
  CGImageRef image = CGImageSourceCreateImageAtIndex(source, 0, NULL);
  NSDictionary *properties = (__bridge_transfer NSDictionary *)CGImageSourceCopyPropertiesAtIndex(source, 0, NULL);
  CFRelease(source);
  if (image == NULL) {
    if (errorOut != NULL) {
      *errorOut = ASVisionCopyCString(@"adapter: ImageIO could not decode the image for Vision OCR.");
    }
    return NO;
  }

  size_t width = CGImageGetWidth(image);
  size_t height = CGImageGetHeight(image);
  if (width == 0 || height == 0 || width > 8192 || height > 8192 || width > (20000000 / height)) {
    CGImageRelease(image);
    if (errorOut != NULL) {
      *errorOut = ASVisionCopyCString(@"adapter: image dimensions exceeded the Vision OCR safety limit.");
    }
    return NO;
  }

  NSNumber *orientationValue = properties[(NSString *)kCGImagePropertyOrientation];
  NSInteger rawOrientation = orientationValue == nil ? 1 : orientationValue.integerValue;
  if (rawOrientation < 1 || rawOrientation > 8) {
    rawOrientation = 1;
  }
  NSError *error = nil;
  NSString *text = ASVisionRecognizeImage(image, (CGImagePropertyOrientation)rawOrientation, &error);
  CGImageRelease(image);
  if (text == nil) {
    if (errorOut != NULL) {
      *errorOut = ASVisionCopyCString([NSString stringWithFormat:@"adapter: Vision OCR failed: %@", error.localizedDescription]);
    }
    return NO;
  }
  [pages addObject:@{ @"pageNumber": @1, @"text": text }];
  return YES;
}

char *adaptive_vision_ocr_json(const char *path, unsigned long maxPages, char **errorOut) {
  @autoreleasepool {
    if (path == NULL || strlen(path) == 0) {
      if (errorOut != NULL) {
        *errorOut = ASVisionCopyCString(@"adapter: Vision OCR requires a non-empty local path.");
      }
      return NULL;
    }
    NSString *pathString = [NSString stringWithUTF8String:path];
    NSURL *url = [NSURL fileURLWithPath:pathString];
    NSString *extension = [[pathString pathExtension] lowercaseString];
    NSMutableArray *pages = [NSMutableArray array];
    NSMutableArray *warnings = [NSMutableArray array];
    NSDate *started = [NSDate date];
    NSUInteger boundedPages = MAX((NSUInteger)1, MIN((NSUInteger)maxPages, (NSUInteger)100));

    BOOL succeeded = [extension isEqualToString:@"pdf"]
      ? ASVisionAppendPDFPages(url, boundedPages, pages, warnings, errorOut)
      : ASVisionAppendImagePage(url, pages, errorOut);
    if (!succeeded) {
      return NULL;
    }

    NSTimeInterval duration = -[started timeIntervalSinceNow] * 1000.0;
    NSDictionary *result = @{
      @"protocolVersion": @"ocr.v1",
      @"provider": @"apple-vision",
      @"modelId": @"com.apple.Vision.VNRecognizeTextRequest",
      @"modelRevision": @"accurate-auto-language-v1",
      @"pages": pages,
      @"durationMs": @((unsigned long long)llround(duration)),
      @"warnings": warnings,
      @"peakRssMb": [NSNull null]
    };
    return ASVisionCopyJSON(result, errorOut);
  }
}

void adaptive_vision_ocr_free(char *value) {
  if (value != NULL) {
    free(value);
  }
}
