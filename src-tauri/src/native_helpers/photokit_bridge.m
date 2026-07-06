#import <Foundation/Foundation.h>
#import <Photos/Photos.h>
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
      *errorOut = ASCopyCString([NSString stringWithFormat:@"adapter: failed to encode PhotoKit JSON: %@", error.localizedDescription]);
    }
    return NULL;
  }
  NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
  return ASCopyCString(json);
}

static NSString *ASPhotosAuthorizationName(PHAuthorizationStatus status) {
  switch (status) {
    case PHAuthorizationStatusNotDetermined:
      return @"not_determined";
    case PHAuthorizationStatusRestricted:
      return @"restricted";
    case PHAuthorizationStatusDenied:
      return @"denied";
    case PHAuthorizationStatusAuthorized:
      return @"authorized";
    case PHAuthorizationStatusLimited:
      return @"limited";
    default:
      return [NSString stringWithFormat:@"unknown_%ld", (long)status];
  }
}

static bool ASPhotosAllowsAccess(PHAuthorizationStatus status) {
  return status == PHAuthorizationStatusAuthorized || status == PHAuthorizationStatusLimited;
}

// The macOS SDK exposes PHAccessLevelAddOnly and PHAccessLevelReadWrite.
// Adaptive Surface uses the read-capable level only for metadata reads and
// does not expose PhotoKit write, pixel, thumbnail, or face APIs.
static PHAccessLevel ASPhotosReadCapableAccessLevel(void) {
  return PHAccessLevelReadWrite;
}

static NSDictionary *ASPhotosStatusDictionary(void) {
  PHAuthorizationStatus status = [PHPhotoLibrary authorizationStatusForAccessLevel:ASPhotosReadCapableAccessLevel()];
  return @{
    @"statusRaw": @((NSInteger)status),
    @"status": ASPhotosAuthorizationName(status),
    @"authorized": @(ASPhotosAllowsAccess(status)),
    @"accessLevel": @"readWriteSdkReadCapable"
  };
}

static void ASSetPhotosPermissionError(PHAuthorizationStatus status, char **errorOut) {
  if (errorOut == NULL) {
    return;
  }
  *errorOut = ASCopyCString([NSString stringWithFormat:@"permission: Photos metadata access is not authorized for Adaptive Surface. statusRaw=%ld status=%@.", (long)status, ASPhotosAuthorizationName(status)]);
}

static bool ASEnsurePhotosAccess(char **errorOut) {
  PHAuthorizationStatus status = [PHPhotoLibrary authorizationStatusForAccessLevel:ASPhotosReadCapableAccessLevel()];
  if (ASPhotosAllowsAccess(status)) {
    return true;
  }
  ASSetPhotosPermissionError(status, errorOut);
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

static id ASNullIfNil(id value) {
  return value == nil ? [NSNull null] : value;
}

char *adaptive_photos_status_json(char **errorOut) {
  @autoreleasepool {
    return ASCopyJSON(ASPhotosStatusDictionary(), errorOut);
  }
}

char *adaptive_photos_request_access_json(char **errorOut) {
  @autoreleasepool {
    __block PHAuthorizationStatus completedStatus = PHAuthorizationStatusNotDetermined;
    dispatch_semaphore_t semaphore = dispatch_semaphore_create(0);
    [PHPhotoLibrary requestAuthorizationForAccessLevel:ASPhotosReadCapableAccessLevel() handler:^(PHAuthorizationStatus status) {
      completedStatus = status;
      dispatch_semaphore_signal(semaphore);
    }];

    dispatch_time_t timeout = dispatch_time(DISPATCH_TIME_NOW, 60 * NSEC_PER_SEC);
    if (dispatch_semaphore_wait(semaphore, timeout) != 0) {
      if (errorOut != NULL) {
        *errorOut = ASCopyCString(@"timeout: Photos permission request timed out before macOS returned a decision.");
      }
      return NULL;
    }

    if (!ASPhotosAllowsAccess(completedStatus)) {
      ASSetPhotosPermissionError(completedStatus, errorOut);
      return NULL;
    }

    return ASCopyJSON(ASPhotosStatusDictionary(), errorOut);
  }
}

char *adaptive_photos_assets_json(unsigned long maxAssets, char **errorOut) {
  @autoreleasepool {
    if (!ASEnsurePhotosAccess(errorOut)) {
      return NULL;
    }

    PHFetchOptions *options = [[PHFetchOptions alloc] init];
    options.sortDescriptors = @[[NSSortDescriptor sortDescriptorWithKey:@"creationDate" ascending:NO]];
    options.fetchLimit = (NSUInteger)maxAssets;

    PHFetchResult<PHAsset *> *assets = [PHAsset fetchAssetsWithMediaType:PHAssetMediaTypeImage options:options];
    NSMutableArray *rows = [NSMutableArray array];
    [assets enumerateObjectsUsingBlock:^(PHAsset *asset, NSUInteger idx, BOOL *stop) {
      (void)idx;
      if (rows.count >= (NSUInteger)maxAssets) {
        *stop = YES;
        return;
      }
      NSMutableDictionary *row = [NSMutableDictionary dictionaryWithDictionary:@{
        @"localIdentifier": asset.localIdentifier ?: @"",
        @"creationDate": ASNullIfNil(ASISODate(asset.creationDate)),
        @"modificationDate": ASNullIfNil(ASISODate(asset.modificationDate)),
        @"pixelWidth": @(asset.pixelWidth),
        @"pixelHeight": @(asset.pixelHeight),
        @"favorite": @(asset.favorite)
      }];
      if (asset.location != nil) {
        CLLocationCoordinate2D coordinate = asset.location.coordinate;
        if (coordinate.latitude >= -90.0 && coordinate.latitude <= 90.0 &&
            coordinate.longitude >= -180.0 && coordinate.longitude <= 180.0) {
          row[@"location"] = @{
            @"lat": @(coordinate.latitude),
            @"lon": @(coordinate.longitude)
          };
        }
      }
      [rows addObject:row];
    }];

    return ASCopyJSON(rows, errorOut);
  }
}

char *adaptive_photos_albums_json(unsigned long maxAlbums, char **errorOut) {
  @autoreleasepool {
    if (!ASEnsurePhotosAccess(errorOut)) {
      return NULL;
    }

    PHFetchOptions *collectionOptions = [[PHFetchOptions alloc] init];
    collectionOptions.fetchLimit = (NSUInteger)maxAlbums;
    PHFetchResult<PHAssetCollection *> *collections =
      [PHAssetCollection fetchAssetCollectionsWithType:PHAssetCollectionTypeAlbum
                                               subtype:PHAssetCollectionSubtypeAny
                                               options:collectionOptions];

    NSMutableArray *rows = [NSMutableArray array];
    [collections enumerateObjectsUsingBlock:^(PHAssetCollection *collection, NSUInteger idx, BOOL *stop) {
      (void)idx;
      if (rows.count >= (NSUInteger)maxAlbums) {
        *stop = YES;
        return;
      }

      PHFetchOptions *assetOptions = [[PHFetchOptions alloc] init];
      assetOptions.predicate = [NSPredicate predicateWithFormat:@"mediaType == %d", PHAssetMediaTypeImage];
      assetOptions.sortDescriptors = @[[NSSortDescriptor sortDescriptorWithKey:@"creationDate" ascending:NO]];
      assetOptions.fetchLimit = 5000;

      PHFetchResult<PHAsset *> *assets = [PHAsset fetchAssetsInAssetCollection:collection options:assetOptions];
      NSMutableArray *assetIdentifiers = [NSMutableArray array];
      [assets enumerateObjectsUsingBlock:^(PHAsset *asset, NSUInteger assetIdx, BOOL *assetStop) {
        (void)assetIdx;
        if (assetIdentifiers.count >= 5000) {
          *assetStop = YES;
          return;
        }
        [assetIdentifiers addObject:asset.localIdentifier ?: @""];
      }];

      [rows addObject:@{
        @"title": collection.localizedTitle ?: @"(Untitled album)",
        @"localIdentifier": collection.localIdentifier ?: @"",
        @"assetLocalIdentifiers": assetIdentifiers
      }];
    }];

    return ASCopyJSON(rows, errorOut);
  }
}

void adaptive_photos_free(char *value) {
  if (value != NULL) {
    free(value);
  }
}
