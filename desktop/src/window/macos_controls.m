#import <AppKit/AppKit.h>
#import <objc/runtime.h>

@interface CybercafeWindowControls : NSObject
@property(nonatomic, weak) NSWindow *window;
@property(nonatomic) CGFloat spacing;
- (void)center:(NSNotification *)notification;
@end

@implementation CybercafeWindowControls
- (void)center:(NSNotification *)notification {
    NSWindow *window = self.window;
    if (!window || (window.styleMask & NSWindowStyleMaskFullScreen)) return;
    NSView *content = window.contentView;
    [content.superview layoutSubtreeIfNeeded];
    NSButton *close = [window standardWindowButton:NSWindowCloseButton];
    NSView *container = close.superview.superview;
    if (!content || !container) return;
    const CGFloat toolbarHeight = 50;
    NSRect frame = container.frame;
    frame.origin.y = NSHeight(window.frame) - toolbarHeight;
    frame.size.height = toolbarHeight;
    if (!NSEqualRects(frame, container.frame)) container.frame = frame;
    [container layoutSubtreeIfNeeded];
    NSPoint center = NSMakePoint(0, content.isFlipped ? toolbarHeight / 2 : NSHeight(content.bounds) - toolbarHeight / 2);
    NSInteger index = 0;
    for (NSNumber *kind in @[@(NSWindowCloseButton), @(NSWindowMiniaturizeButton), @(NSWindowZoomButton)]) {
        NSButton *button = [window standardWindowButton:kind.integerValue];
        if (!button) continue;
        NSPoint target = [button.superview convertPoint:center fromView:content];
        NSPoint origin = NSMakePoint(14 + index * self.spacing, target.y - NSHeight(button.frame) / 2);
        if (!NSEqualPoints(origin, button.frame.origin)) [button setFrameOrigin:origin];
        index++;
    }
}
- (void)dealloc {
    [NSNotificationCenter.defaultCenter removeObserver:self];
}
@end

void cybercafe_center_window_controls(void *nativeWindow) {
    NSWindow *window = (__bridge NSWindow *)nativeWindow;
    static char controlsKey;
    CybercafeWindowControls *controls = objc_getAssociatedObject(window, &controlsKey);
    if (!controls) {
        NSButton *close = [window standardWindowButton:NSWindowCloseButton];
        NSButton *mini = [window standardWindowButton:NSWindowMiniaturizeButton];
        if (!close || !mini) return;
        controls = [CybercafeWindowControls new];
        controls.window = window;
        controls.spacing = NSMinX(mini.frame) - NSMinX(close.frame);
        objc_setAssociatedObject(window, &controlsKey, controls, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        // AppKit sends update before displaying the window; no deferred correction.
        [NSNotificationCenter.defaultCenter addObserver:controls selector:@selector(center:)
            name:NSWindowDidUpdateNotification object:window];
    }
    [controls center:nil];
}
