// Dock Quit and Cmd+Q use AppKit termination, which Tao does not route through
// ExitRequested. Keep Tao's delegate and add only the missing termination hook.
#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#include <stdbool.h>
#include <stdio.h>

extern bool cybercafe_exit_ready(void);
extern void cybercafe_request_exit(void);

static NSApplicationTerminateReply shouldTerminate(id self, SEL command, NSApplication *sender) {
    if (cybercafe_exit_ready()) return NSTerminateNow;
    cybercafe_request_exit();
    return NSTerminateCancel;
}

bool cybercafe_install_quit_handler(void) {
    id delegate = NSApplication.sharedApplication.delegate;
    if (!delegate) return false;
    char types[32];
    snprintf(types, sizeof(types), "%s@:@", @encode(NSApplicationTerminateReply));
    return class_addMethod(object_getClass(delegate), @selector(applicationShouldTerminate:),
                           (IMP)shouldTerminate, types);
}
