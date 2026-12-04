#import <AppKit/AppKit.h>
#import <objc/runtime.h>

// The native controls belong to the fixed 50pt first toolbar row.
void cybercafe_center_window_controls(void *nativeWindow) {
    NSWindow *window = (__bridge NSWindow *)nativeWindow;
    static char spacingKey, pendingKey;
    NSButton *close = [window standardWindowButton:NSWindowCloseButton];
    NSButton *mini = [window standardWindowButton:NSWindowMiniaturizeButton];
    if (!close || !mini) return;
    if (!objc_getAssociatedObject(window, &spacingKey)) {
        objc_setAssociatedObject(window, &spacingKey, @(NSMinX(mini.frame) - NSMinX(close.frame)), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    if ([objc_getAssociatedObject(window, &pendingKey) boolValue]) return;
    objc_setAssociatedObject(window, &pendingKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    __weak NSWindow *weakWindow = window;
    // Run after AppKit finishes this resize/focus/restore layout, not before it.
    dispatch_async(dispatch_get_main_queue(), ^{
        NSWindow *window = weakWindow;
        if (!window) return;
        objc_setAssociatedObject(window, &pendingKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        if (window.miniaturized || (window.styleMask & NSWindowStyleMaskFullScreen)) return;
        NSView *content = window.contentView;
        NSButton *close = [window standardWindowButton:NSWindowCloseButton];
        NSView *container = close.superview.superview;
        if (!content || !container) return;
        const CGFloat toolbarHeight = 50;
        NSRect frame = container.frame;
        frame.origin.y = NSHeight(window.frame) - toolbarHeight;
        frame.size.height = toolbarHeight;
        if (!NSEqualRects(frame, container.frame)) container.frame = frame;
        NSPoint center = NSMakePoint(0, content.isFlipped ? toolbarHeight / 2 : NSHeight(content.bounds) - toolbarHeight / 2);
        CGFloat spacing = [objc_getAssociatedObject(window, &spacingKey) doubleValue];
        NSInteger index = 0;
        for (NSNumber *kind in @[@(NSWindowCloseButton), @(NSWindowMiniaturizeButton), @(NSWindowZoomButton)]) {
            NSButton *button = [window standardWindowButton:kind.integerValue];
            if (!button) continue;
            NSPoint target = [button.superview convertPoint:center fromView:content];
            NSPoint origin = NSMakePoint(14 + index * spacing, target.y - NSHeight(button.frame) / 2);
            if (!NSEqualPoints(origin, button.frame.origin)) [button setFrameOrigin:origin];
            index++;
        }
    });
}
