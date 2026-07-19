#import <EventKit/EventKit.h>
#import <Foundation/Foundation.h>
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>

static char *ASCopyCString(NSString *value) {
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

static char *ASCopyJSON(id object, char **errorOut) {
  NSError *error = nil;
  NSData *data = [NSJSONSerialization dataWithJSONObject:object options:0 error:&error];
  if (data == nil) {
    if (errorOut != NULL) {
      *errorOut = ASCopyCString([NSString stringWithFormat:@"adapter: failed to encode EventKit JSON: %@", error.localizedDescription]);
    }
    return NULL;
  }
  NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
  return ASCopyCString(json);
}

static NSString *ASAuthorizationName(EKAuthorizationStatus status) {
  switch (status) {
    case EKAuthorizationStatusNotDetermined:
      return @"not_determined";
    case EKAuthorizationStatusRestricted:
      return @"restricted";
    case EKAuthorizationStatusDenied:
      return @"denied";
    default:
      if ((NSInteger)status == 3) {
        return @"full_access";
      }
      if ((NSInteger)status == 4) {
        return @"write_only";
      }
      return [NSString stringWithFormat:@"unknown_%ld", (long)status];
  }
}

static bool ASStatusAllowsAccess(EKAuthorizationStatus status) {
  return (NSInteger)status == 3;
}

static void ASSetPermissionError(EKEntityType entityType, EKAuthorizationStatus status, char **errorOut) {
  if (errorOut == NULL) {
    return;
  }
  NSString *name = entityType == EKEntityTypeEvent ? @"Calendar" : @"Reminders";
  NSString *statusName = ASAuthorizationName(status);
  NSString *extra = (NSInteger)status == 4
    ? @" Write-only access is not enough because Adaptive Surface needs read/list access."
    : @"";
  *errorOut = ASCopyCString([NSString stringWithFormat:@"permission: %@ access is not authorized for Adaptive Surface. statusRaw=%ld status=%@.%@", name, (long)status, statusName, extra]);
}

static bool ASRequestAccess(EKEntityType entityType, EKEventStore *store, char **errorOut) {
  __block BOOL granted = NO;
  __block NSError *requestError = nil;
  dispatch_semaphore_t semaphore = dispatch_semaphore_create(0);

  // Runtime selector checks keep the macOS 13 fallback safe even though this
  // file is compiled against an SDK that marks the macOS 14 APIs as newer.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wunguarded-availability-new"
  if (entityType == EKEntityTypeEvent && [store respondsToSelector:@selector(requestFullAccessToEventsWithCompletion:)]) {
    [store requestFullAccessToEventsWithCompletion:^(BOOL didGrant, NSError *error) {
      granted = didGrant;
      requestError = error;
      dispatch_semaphore_signal(semaphore);
    }];
  } else if (entityType == EKEntityTypeReminder && [store respondsToSelector:@selector(requestFullAccessToRemindersWithCompletion:)]) {
    [store requestFullAccessToRemindersWithCompletion:^(BOOL didGrant, NSError *error) {
      granted = didGrant;
      requestError = error;
      dispatch_semaphore_signal(semaphore);
    }];
  } else {
    [store requestAccessToEntityType:entityType completion:^(BOOL didGrant, NSError *error) {
      granted = didGrant;
      requestError = error;
      dispatch_semaphore_signal(semaphore);
    }];
  }
#pragma clang diagnostic pop

  dispatch_time_t timeout = dispatch_time(DISPATCH_TIME_NOW, 60 * NSEC_PER_SEC);
  if (dispatch_semaphore_wait(semaphore, timeout) != 0) {
    if (errorOut != NULL) {
      NSString *name = entityType == EKEntityTypeEvent ? @"Calendar" : @"Reminders";
      *errorOut = ASCopyCString([NSString stringWithFormat:@"timeout: %@ permission request timed out before macOS returned a decision.", name]);
    }
    return false;
  }

  if (requestError != nil) {
    if (errorOut != NULL) {
      NSString *name = entityType == EKEntityTypeEvent ? @"Calendar" : @"Reminders";
      *errorOut = ASCopyCString([NSString stringWithFormat:@"permission: %@ requestAccess failed before prompting or before a decision completed: %@", name, requestError.localizedDescription]);
    }
    return false;
  }

  if (!granted) {
    ASSetPermissionError(entityType, [EKEventStore authorizationStatusForEntityType:entityType], errorOut);
    return false;
  }

  return true;
}

static bool ASEnsureAccess(EKEntityType entityType, EKEventStore *store, char **errorOut) {
  EKAuthorizationStatus status = [EKEventStore authorizationStatusForEntityType:entityType];
  if (ASStatusAllowsAccess(status)) {
    return true;
  }

  if (status == EKAuthorizationStatusNotDetermined) {
    if (!ASRequestAccess(entityType, store, errorOut)) {
      return false;
    }
    status = [EKEventStore authorizationStatusForEntityType:entityType];
    if (ASStatusAllowsAccess(status)) {
      return true;
    }
  }

  ASSetPermissionError(entityType, status, errorOut);
  return false;
}

static NSString *ASISODate(NSDate *date) {
  if (date == nil) {
    return nil;
  }
  static NSISO8601DateFormatter *formatter = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    formatter = [[NSISO8601DateFormatter alloc] init];
  });
  return [formatter stringFromDate:date];
}

static bool ASParticipantIsCurrentUser(EKParticipant *participant) {
  if (participant == nil) {
    return false;
  }
  if (![participant respondsToSelector:@selector(isCurrentUser)]) {
    return false;
  }
  return [participant isCurrentUser];
}

static NSString *ASParticipantDisplayName(EKParticipant *participant) {
  if (participant == nil) {
    return nil;
  }
  NSString *name = participant.name;
  if (name.length == 0) {
    name = participant.URL.resourceSpecifier;
  }
  if (name.length == 0) {
    return nil;
  }
  return name;
}

static void ASAddParticipantName(NSMutableArray *names, EKParticipant *participant) {
  if (ASParticipantIsCurrentUser(participant)) {
    return;
  }
  NSString *name = ASParticipantDisplayName(participant);
  if (name.length == 0 || [names containsObject:name]) {
    return;
  }
  [names addObject:name];
}

static NSArray *ASAttendeeNamesForEvent(EKEvent *event) {
  NSMutableArray *names = [NSMutableArray array];
  ASAddParticipantName(names, event.organizer);
  for (EKParticipant *participant in event.attendees ?: @[]) {
    ASAddParticipantName(names, participant);
  }
  return names;
}

static char *ASCalendarEventsJSON(unsigned int daysBack, unsigned int daysAhead, unsigned long limit, char **errorOut) {
  @autoreleasepool {
    EKEventStore *store = [[EKEventStore alloc] init];
    if (!ASEnsureAccess(EKEntityTypeEvent, store, errorOut)) {
      return NULL;
    }

    NSCalendar *calendar = [NSCalendar currentCalendar];
    NSDate *today = [calendar startOfDayForDate:[NSDate date]];
    NSDate *start = [calendar dateByAddingUnit:NSCalendarUnitDay value:-(NSInteger)daysBack toDate:today options:0];
    NSDate *end = [calendar dateByAddingUnit:NSCalendarUnitDay value:daysAhead toDate:today options:0];
    NSPredicate *predicate = [store predicateForEventsWithStartDate:start endDate:end calendars:nil];
    NSArray<EKEvent *> *events = [[store eventsMatchingPredicate:predicate] sortedArrayUsingComparator:^NSComparisonResult(EKEvent *left, EKEvent *right) {
      return [left.startDate compare:right.startDate];
    }];

    NSMutableArray *rows = [NSMutableArray array];
    NSUInteger maxRows = (NSUInteger)limit;
    for (EKEvent *event in events) {
      if (rows.count >= maxRows) {
        break;
      }
      [rows addObject:@{
        @"id": event.eventIdentifier ?: [[NSUUID UUID] UUIDString],
        @"title": event.title ?: @"(No title)",
        @"calendarName": event.calendar.title ?: @"Calendar",
        @"startAt": ASISODate(event.startDate) ?: @"",
        @"endAt": ASISODate(event.endDate) ?: [NSNull null],
        @"location": event.location ?: [NSNull null],
        @"notes": event.notes ?: [NSNull null],
        @"attendees": ASAttendeeNamesForEvent(event)
      }];
    }

    return ASCopyJSON(rows, errorOut);
  }
}

char *adaptive_calendar_events_json(unsigned int daysAhead, unsigned long limit, char **errorOut) {
  return ASCalendarEventsJSON(0, daysAhead, limit, errorOut);
}

char *adaptive_calendar_events_json_v2(unsigned int daysBack, unsigned int daysAhead, unsigned long limit, char **errorOut) {
  return ASCalendarEventsJSON(daysBack, daysAhead, limit, errorOut);
}

char *adaptive_reminders_json(bool includeCompleted, unsigned long limit, char **errorOut) {
  @autoreleasepool {
    EKEventStore *store = [[EKEventStore alloc] init];
    if (!ASEnsureAccess(EKEntityTypeReminder, store, errorOut)) {
      return NULL;
    }

    NSPredicate *predicate = [store predicateForRemindersInCalendars:nil];
    dispatch_semaphore_t semaphore = dispatch_semaphore_create(0);
    __block NSArray<EKReminder *> *loaded = @[];
    [store fetchRemindersMatchingPredicate:predicate completion:^(NSArray<EKReminder *> *reminders) {
      loaded = reminders ?: @[];
      dispatch_semaphore_signal(semaphore);
    }];

    dispatch_time_t timeout = dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_SEC);
    if (dispatch_semaphore_wait(semaphore, timeout) != 0) {
      if (errorOut != NULL) {
        *errorOut = ASCopyCString(@"timeout: Reminders fetch timed out.");
      }
      return NULL;
    }

    NSMutableArray *rows = [NSMutableArray array];
    NSUInteger maxRows = (NSUInteger)limit;
    NSCalendar *calendar = [NSCalendar currentCalendar];
    for (EKReminder *reminder in loaded) {
      if (rows.count >= maxRows) {
        break;
      }
      if (!includeCompleted && reminder.completed) {
        continue;
      }
      NSDate *due = reminder.dueDateComponents == nil ? nil : [calendar dateFromComponents:reminder.dueDateComponents];
      [rows addObject:@{
        @"id": reminder.calendarItemIdentifier ?: [[NSUUID UUID] UUIDString],
        @"title": reminder.title ?: @"(No title)",
        @"listName": reminder.calendar.title ?: @"Reminders",
        @"dueAt": ASISODate(due) ?: [NSNull null],
        @"completed": @(reminder.completed),
        @"notes": reminder.notes ?: [NSNull null]
      }];
    }

    return ASCopyJSON(rows, errorOut);
  }
}

char *adaptive_eventkit_status_json(bool reminders, char **errorOut) {
  @autoreleasepool {
    EKEntityType entityType = reminders ? EKEntityTypeReminder : EKEntityTypeEvent;
    EKAuthorizationStatus status = [EKEventStore authorizationStatusForEntityType:entityType];
    NSDictionary *result = @{
      @"statusRaw": @((NSInteger)status),
      @"status": ASAuthorizationName(status),
      @"authorized": @(ASStatusAllowsAccess(status))
    };
    return ASCopyJSON(result, errorOut);
  }
}

char *adaptive_eventkit_request_access_json(bool reminders, char **errorOut) {
  @autoreleasepool {
    EKEntityType entityType = reminders ? EKEntityTypeReminder : EKEntityTypeEvent;
    EKEventStore *store = [[EKEventStore alloc] init];
    EKAuthorizationStatus status = [EKEventStore authorizationStatusForEntityType:entityType];

    // Never prompt from a status refresh. This entry point is called only by
    // the explicit Request/Test button in the permission center.
    if (status == EKAuthorizationStatusNotDetermined) {
      char *requestError = NULL;
      if (!ASRequestAccess(entityType, store, &requestError)) {
        status = [EKEventStore authorizationStatusForEntityType:entityType];
        // A user choosing Don't Allow is a valid permission result, not an
        // adapter failure. Return the new status so the UI can offer Settings.
        if (status == EKAuthorizationStatusDenied || status == EKAuthorizationStatusRestricted) {
          free(requestError);
        } else {
          if (errorOut != NULL) {
            *errorOut = requestError;
          } else {
            free(requestError);
          }
          return NULL;
        }
      }
    }

    status = [EKEventStore authorizationStatusForEntityType:entityType];
    NSDictionary *result = @{
      @"statusRaw": @((NSInteger)status),
      @"status": ASAuthorizationName(status),
      @"authorized": @(ASStatusAllowsAccess(status))
    };
    return ASCopyJSON(result, errorOut);
  }
}

// Accepts ISO-8601 (e.g. 2026-07-03T10:00:00Z) or local "yyyy-MM-dd HH:mm".
static NSDate *ASParseFlexibleDate(NSString *value) {
  if (value == nil || value.length == 0) {
    return nil;
  }
  static NSISO8601DateFormatter *isoFormatter = nil;
  static NSDateFormatter *simpleFormatter = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    isoFormatter = [[NSISO8601DateFormatter alloc] init];
    simpleFormatter = [[NSDateFormatter alloc] init];
    simpleFormatter.locale = [NSLocale localeWithLocaleIdentifier:@"en_US_POSIX"];
    simpleFormatter.dateFormat = @"yyyy-MM-dd HH:mm";
    simpleFormatter.timeZone = [NSTimeZone localTimeZone];
  });
  NSDate *date = [isoFormatter dateFromString:value];
  if (date == nil) {
    date = [simpleFormatter dateFromString:value];
  }
  return date;
}

static NSString *ASStringFromC(const char *value) {
  if (value == NULL) {
    return @"";
  }
  NSString *converted = [NSString stringWithUTF8String:value];
  return converted ?: @"";
}

static EKCalendar *ASFindCalendar(EKEventStore *store, EKEntityType entityType, NSString *requestedName) {
  if (requestedName.length > 0) {
    for (EKCalendar *calendar in [store calendarsForEntityType:entityType]) {
      if ([calendar.title isEqualToString:requestedName]) {
        return calendar;
      }
    }
  }
  if (entityType == EKEntityTypeReminder) {
    return [store defaultCalendarForNewReminders];
  }
  return store.defaultCalendarForNewEvents;
}

// In-process EventKit writes. These exist because the previous write path
// compiled ad-hoc Swift helpers through /usr/bin/swift, and macOS privacy
// grants do not reliably extend to helper processes (see
// docs/debug/native-provider-root-cause.md). Reads and writes now share the
// same in-process permission story.

char *adaptive_calendar_create_event_json(const char *title, const char *startAt, const char *endAt, const char *calendarName, const char *notes, char **errorOut) {
  @autoreleasepool {
    EKEventStore *store = [[EKEventStore alloc] init];
    if (!ASEnsureAccess(EKEntityTypeEvent, store, errorOut)) {
      return NULL;
    }

    NSString *titleValue = ASStringFromC(title);
    if (titleValue.length == 0) {
      if (errorOut != NULL) {
        *errorOut = ASCopyCString(@"unsupported: Calendar event title is required.");
      }
      return NULL;
    }

    NSDate *start = ASParseFlexibleDate(ASStringFromC(startAt));
    if (start == nil) {
      if (errorOut != NULL) {
        *errorOut = ASCopyCString(@"unsupported: Calendar start date must be ISO-8601 or yyyy-MM-dd HH:mm.");
      }
      return NULL;
    }
    NSDate *end = ASParseFlexibleDate(ASStringFromC(endAt));
    if (end == nil || [end compare:start] != NSOrderedDescending) {
      end = [start dateByAddingTimeInterval:3600];
    }

    EKCalendar *calendar = ASFindCalendar(store, EKEntityTypeEvent, ASStringFromC(calendarName));
    if (calendar == nil) {
      if (errorOut != NULL) {
        *errorOut = ASCopyCString(@"unavailable: No writable calendar was found for new events.");
      }
      return NULL;
    }

    EKEvent *event = [EKEvent eventWithEventStore:store];
    event.title = titleValue;
    event.startDate = start;
    event.endDate = end;
    event.calendar = calendar;
    NSString *notesValue = ASStringFromC(notes);
    if (notesValue.length > 0) {
      event.notes = notesValue;
    }

    NSError *saveError = nil;
    if (![store saveEvent:event span:EKSpanThisEvent commit:YES error:&saveError]) {
      if (errorOut != NULL) {
        *errorOut = ASCopyCString([NSString stringWithFormat:@"adapter: Calendar event save failed: %@", saveError.localizedDescription ?: @"unknown error"]);
      }
      return NULL;
    }

    return ASCopyJSON(@{
      @"id": event.eventIdentifier ?: @"",
      @"title": titleValue,
      @"calendarName": calendar.title ?: @"Calendar",
      @"startAt": ASISODate(start) ?: @"",
      @"endAt": ASISODate(end) ?: @"",
    }, errorOut);
  }
}

char *adaptive_reminder_create_json(const char *title, const char *dueAt, const char *listName, const char *notes, char **errorOut) {
  @autoreleasepool {
    EKEventStore *store = [[EKEventStore alloc] init];
    if (!ASEnsureAccess(EKEntityTypeReminder, store, errorOut)) {
      return NULL;
    }

    NSString *titleValue = ASStringFromC(title);
    if (titleValue.length == 0) {
      if (errorOut != NULL) {
        *errorOut = ASCopyCString(@"unsupported: Reminder title is required.");
      }
      return NULL;
    }

    NSString *dueValue = ASStringFromC(dueAt);
    NSDate *due = ASParseFlexibleDate(dueValue);
    if (dueValue.length > 0 && due == nil) {
      if (errorOut != NULL) {
        *errorOut = ASCopyCString(@"unsupported: Reminder due date must be ISO-8601 or yyyy-MM-dd HH:mm.");
      }
      return NULL;
    }

    EKCalendar *calendar = ASFindCalendar(store, EKEntityTypeReminder, ASStringFromC(listName));
    if (calendar == nil) {
      if (errorOut != NULL) {
        *errorOut = ASCopyCString(@"unavailable: No writable reminders list was found.");
      }
      return NULL;
    }

    EKReminder *reminder = [EKReminder reminderWithEventStore:store];
    reminder.title = titleValue;
    reminder.calendar = calendar;
    NSString *notesValue = ASStringFromC(notes);
    if (notesValue.length > 0) {
      reminder.notes = notesValue;
    }
    if (due != nil) {
      NSCalendar *systemCalendar = [NSCalendar currentCalendar];
      reminder.dueDateComponents = [systemCalendar
        components:(NSCalendarUnitYear | NSCalendarUnitMonth | NSCalendarUnitDay | NSCalendarUnitHour | NSCalendarUnitMinute)
          fromDate:due];
    }

    NSError *saveError = nil;
    if (![store saveReminder:reminder commit:YES error:&saveError]) {
      if (errorOut != NULL) {
        *errorOut = ASCopyCString([NSString stringWithFormat:@"adapter: Reminder save failed: %@", saveError.localizedDescription ?: @"unknown error"]);
      }
      return NULL;
    }

    return ASCopyJSON(@{
      @"id": reminder.calendarItemIdentifier ?: @"",
      @"title": titleValue,
      @"listName": calendar.title ?: @"Reminders",
      @"dueAt": dueValue.length > 0 ? (ASISODate(due) ?: @"") : @"",
    }, errorOut);
  }
}

// completedFlag: -1 leaves completion unchanged, 0 marks incomplete, 1 marks complete.
char *adaptive_reminder_update_json(const char *reminderId, const char *dueAt, int completedFlag, char **errorOut) {
  @autoreleasepool {
    EKEventStore *store = [[EKEventStore alloc] init];
    if (!ASEnsureAccess(EKEntityTypeReminder, store, errorOut)) {
      return NULL;
    }

    NSString *idValue = ASStringFromC(reminderId);
    EKCalendarItem *item = idValue.length > 0 ? [store calendarItemWithIdentifier:idValue] : nil;
    if (item == nil || ![item isKindOfClass:[EKReminder class]]) {
      if (errorOut != NULL) {
        *errorOut = ASCopyCString(@"unavailable: Reminder not found for the given identifier.");
      }
      return NULL;
    }
    EKReminder *reminder = (EKReminder *)item;

    NSString *dueValue = ASStringFromC(dueAt);
    if (dueValue.length > 0) {
      NSDate *due = ASParseFlexibleDate(dueValue);
      if (due == nil) {
        if (errorOut != NULL) {
          *errorOut = ASCopyCString(@"unsupported: Reminder due date must be ISO-8601 or yyyy-MM-dd HH:mm.");
        }
        return NULL;
      }
      NSCalendar *systemCalendar = [NSCalendar currentCalendar];
      reminder.dueDateComponents = [systemCalendar
        components:(NSCalendarUnitYear | NSCalendarUnitMonth | NSCalendarUnitDay | NSCalendarUnitHour | NSCalendarUnitMinute)
          fromDate:due];
    }
    if (completedFlag == 0) {
      reminder.completed = NO;
    } else if (completedFlag == 1) {
      reminder.completed = YES;
    }

    NSError *saveError = nil;
    if (![store saveReminder:reminder commit:YES error:&saveError]) {
      if (errorOut != NULL) {
        *errorOut = ASCopyCString([NSString stringWithFormat:@"adapter: Reminder update failed: %@", saveError.localizedDescription ?: @"unknown error"]);
      }
      return NULL;
    }

    return ASCopyJSON(@{
      @"id": reminder.calendarItemIdentifier ?: @"",
      @"title": reminder.title ?: @"",
      @"completed": @(reminder.completed),
    }, errorOut);
  }
}

void adaptive_eventkit_free(char *value) {
  if (value != NULL) {
    free(value);
  }
}
