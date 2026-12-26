#import <AppKit/AppKit.h>
#include <filesystem>
#include <set>

// Main thread only. Archicad may expose an invented document directory in demo.
std::set<std::filesystem::path> demoDocuments() {
    namespace fs = std::filesystem;
    std::set<fs::path> result;
    @autoreleasepool {
        for (NSWindow *window in [NSApp windows]) {

            NSString *title = [window title];
            if (![title localizedCaseInsensitiveContainsString:@".ifc"]) title = [window accessibilityTitle];
            NSString *represented = [window representedFilename];
            NSString *filename = [represented lastPathComponent];
            if ([[[filename pathExtension] lowercaseString] isEqualToString:@"ifc"]) {
                result.emplace([represented fileSystemRepresentation]);
                title = filename;
            } else {
                // macOS can append the document folder and the application name.
                if (!title.length) continue;
                NSRange ext = [title rangeOfString:@".ifc" options:NSCaseInsensitiveSearch|NSBackwardsSearch];
                if (ext.location == NSNotFound) continue;
                if (NSMaxRange(ext) < title.length && ![[NSCharacterSet whitespaceCharacterSet] characterIsMember:[title characterAtIndex:NSMaxRange(ext)]]) continue;
                title = [title substringToIndex:NSMaxRange(ext)];
                title = [title stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
            }
            if (![[[title pathExtension] lowercaseString] isEqualToString:@"ifc"] ||
                ![title isEqualToString:[title lastPathComponent]]) continue;
            for (NSString *arg in [[NSProcessInfo processInfo] arguments])
                if ([arg isAbsolutePath] && [[arg lastPathComponent] isEqualToString:title])
                    result.emplace([arg fileSystemRepresentation]);
            for (NSURL *url in [[NSFileManager defaultManager] URLsForDirectory:NSDownloadsDirectory inDomains:NSUserDomainMask])
                result.emplace([[url URLByAppendingPathComponent:title] fileSystemRepresentation]);
        }
    }
    return result;
}
