/*
 * Global mouse and keyboard events, used for mouse button hotkeys, "OCR on Print Screen"
 * and forwarding the mouse to the click-through overlay.
 *
 * uiohook (X11/Windows/macOS) provides everything, but on Wayland it only sees events sent to
 * XWayland windows. On Wayland, mouse buttons and Print Screen are read from the kernel input
 * devices instead (when the user granted access), and the matching uiohook events are dropped
 * so nothing fires twice. On KDE Plasma, pointer motion comes from KWin (see kwin_pointer.ts);
 * uiohook's motion events are dropped on Wayland because they use XWayland's coordinates.
 */

import { EventEmitter } from 'events';
import { UiohookKey, uIOhook } from 'uiohook-napi';
import { isWaylandSession } from '../util/environment.util';
import { EvdevInput, getEvdevStatus } from '../util/wayland/evdev_input';
import { KWinPointerFeed } from '../util/wayland/kwin_pointer';
import { detectCompositor } from '../util/wayland/wayland_compositor';

const FORWARDED_EVENTS = [ 'mousedown', 'mouseup', 'mousemove', 'wheel', 'click', 'keydown', 'keyup' ] as const;

class GlobalInput extends EventEmitter {

    private evdev: EvdevInput | undefined;
    private pointerFeed: KWinPointerFeed | undefined;
    private initialized = false;

    /**
     * Whether "mousemove" reports the cursor everywhere, in screen coordinates.
     * Always true outside Wayland; on Wayland only while the KWin feed runs.
     */
    get providesPointerPosition(): boolean {
        return !isWaylandSession || Boolean( this.pointerFeed?.isRunning );
    }

    init() {

        if ( this.initialized ) return;
        this.initialized = true;

        this.setMaxListeners( 50 );

        FORWARDED_EVENTS.forEach( eventName => {
            uIOhook.on( eventName as any, ( event: any ) => {
                if ( this.isProvidedByEvdev( eventName, event ) ) return;
                if ( eventName === 'mousemove' && isWaylandSession ) return;
                this.emit( eventName, event );
            });
        });

        if ( isWaylandSession && process.env.YOMININJA_DISABLE_EVDEV !== '1' )
            this.startEvdev();

        if (
            isWaylandSession &&
            detectCompositor() === 'kde' &&
            process.env.YOMININJA_DISABLE_KWIN_POINTER !== '1'
        )
            this.startPointerFeed();
    }

    private async startPointerFeed() {

        this.pointerFeed = new KWinPointerFeed();
        this.pointerFeed.on( 'position', ( position: { x: number, y: number } ) => {
            this.emit( 'mousemove', { ...position, source: 'kwin' } );
        });

        const started = await this.pointerFeed.start();
        this.emit( 'pointer-tracking-changed', started );

        // A leftover script would keep calling a D-Bus service that's gone
        process.once( 'exit', () => this.pointerFeed?.stopSync() );
    }

    startEvdev() {

        if ( !this.evdev ) {
            this.evdev = new EvdevInput();
            [ 'mousedown', 'mouseup', 'keydown', 'keyup' ].forEach( eventName => {
                this.evdev?.on( eventName, event => this.emit( eventName, event ) );
            });
        }

        this.evdev.start();

        const status = getEvdevStatus();
        if ( status.mice.readable === 0 ) {
            console.log('[input] Mouse button hotkeys only work while an XWayland window is focused. Grant input access in Settings → Hotkeys to use them everywhere.');
        }
    }

    /** Picks up devices that became readable (or stopped being readable) after an access change. */
    rescanDevices() {
        if ( !isWaylandSession ) return;
        this.evdev?.stop();
        this.startEvdev();
    }

    /** Removes the input event handlers (they're registered again when settings change). */
    removeInputListeners() {
        FORWARDED_EVENTS.forEach( eventName => this.removeAllListeners( eventName ) );
    }

    stop() {
        this.evdev?.stop();
        this.pointerFeed?.stopSync();
        this.emit( 'pointer-tracking-changed', false );
    }

    private isProvidedByEvdev( eventName: string, event: any ): boolean {

        if ( !this.evdev ) return false;

        if ( eventName === 'mousedown' || eventName === 'mouseup' )
            return this.evdev.providesMouseButtons;

        // Only Print Screen is read from keyboards
        if ( eventName === 'keydown' || eventName === 'keyup' )
            return this.evdev.providesPrintScreen && event?.keycode === UiohookKey.PrintScreen;

        return false;
    }
}

export const globalInput = new GlobalInput();
