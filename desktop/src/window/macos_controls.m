#import <AppKit/AppKit.h>

// Use coordinate conversion rather than Wry's titlebar inset: the native
// button superview and its vertical origin vary with the AppKit titlebar style.
void cybercafe_center_window_controls(void *nativeWindow, double height) {
    NSWindow *window = (__bridge NSWindow *)nativeWindow;
    NSView *content = window.contentView;
    NSButton *close = [window standardWindowButton:NSWindowCloseButton];
    if (!content || !close.superview.superview) return;
    NSView *container = close.superview.superview;
    NSRect frame = container.frame;
    frame.origin.y = NSHeight(window.frame) - height;
    frame.size.height = height;
    [container setFrame:frame];
    NSPoint center = NSMakePoint(0, content.isFlipped ? height / 2 : NSHeight(content.bounds) - height / 2);
    NSButton *mini = [window standardWindowButton:NSWindowMiniaturizeButton];
    CGFloat spacing = mini ? NSMinX(mini.frame) - NSMinX(close.frame) : 20;
    NSInteger index = 0;
    for (NSNumber *kind in @[@(NSWindowCloseButton), @(NSWindowMiniaturizeButton), @(NSWindowZoomButton)]) {
        NSButton *button = [window standardWindowButton:kind.integerValue];
        if (!button) continue;
        NSPoint target = [button.superview convertPoint:center fromView:content];
        [button setFrameOrigin:NSMakePoint(14 + index * spacing, target.y - NSHeight(button.frame) / 2)];
        index++;
    }
}
