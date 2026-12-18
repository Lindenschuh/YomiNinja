/*
 * Reads mouse buttons (and optionally the Print Screen key) straight from the Linux kernel
 * input devices (/dev/input/event*).
 *
 * Wayland compositors only deliver input to the focused window, and uiohook (X11) only sees
 * XWayland windows. The kernel input layer sees everything, regardless of the compositor.
 *
 * Access to /dev/input requires permission, granted by a udev rule (see input_permissions.ts):
 * mice by default, keyboards only if the user opts in (needed for Print Screen).
 *
 * Privacy: keyboard events are only used to track modifier keys and detect Print Screen.
 * No other key is emitted or stored.
 *
 * Each device is read by a `cat` child process: reading a character device through Node's
 * fs streams would block a libuv thread pool worker per device, stalling all file I/O.
 */

import { ChildProcess, spawn } from 'child_process';
import { EventEmitter } from 'events';
import fs from 'fs';
import { screen } from 'electron';

const EV_KEY = 0x01;

// Only informative (consumers match the button), and unreliable on Wayland anyway
function getCursorPoint(): { x: number, y: number } {
    try {
        return screen.getCursorScreenPoint();
    } catch {
        return { x: 0, y: 0 };
    }
}

// Linux button codes -> uiohook button numbers (same mapping uiohook uses on X11)
const MOUSE_BUTTONS: Record< number, number > = {
    0x110: 1, // BTN_LEFT
    0x111: 2, // BTN_RIGHT
    0x112: 3, // BTN_MIDDLE
    0x113: 4, // BTN_SIDE (back)
    0x116: 4, // BTN_BACK
    0x114: 5, // BTN_EXTRA (forward)
    0x115: 5, // BTN_FORWARD
};

const KEY_SYSRQ = 99; // Print Screen
const UIOHOOK_PRINT_SCREEN = 3639;

const MODIFIERS: Record< number, 'alt' | 'ctrl' | 'shift' | 'meta' > = {
    56: 'alt', 100: 'alt',
    29: 'ctrl', 97: 'ctrl',
    42: 'shift', 54: 'shift',
    125: 'meta', 126: 'meta',
};

type InputDevice = {
    name: string;
    eventNode: string; // e.g. event5
    hasMouseButtons: boolean;
    hasPrintScreen: boolean;
};

export type EvdevStatus = {
    mice: { total: number, readable: number };
    keyboards: { total: number, readable: number };
};

/** Parses /proc/bus/input/devices to find mice and keyboards with a Print Screen key. */
export function listInputDevices( procText?: string ): InputDevice[] {

    let text = procText;
    if ( text === undefined ) {
        try {
            text = fs.readFileSync( '/proc/bus/input/devices', 'utf8' );
        } catch {
            return [];
        }
    }

    const hasBit = ( bitmap: string | undefined, bit: number ): boolean => {
        if ( !bitmap ) return false;
        // Hex words, most significant first, each the size of a C long
        const words = bitmap.trim().split( /\s+/ ).reverse();
        const wordBits = process.arch.includes('64') ? 64 : 32;
        const word = words[ Math.floor( bit / wordBits ) ];
        if ( !word ) return false;
        return ( ( BigInt( '0x' + word ) >> BigInt( bit % wordBits ) ) & 1n ) === 1n;
    };

    return text
        .split( /\n\s*\n/ )
        .map( block => {
            const name = block.match( /^N: Name="(.*)"$/m )?.[1] || '';
            const eventNode = block.match( /^H: Handlers=.*\b(event\d+)\b/m )?.[1];
            const keyBitmap = block.match( /^B: KEY=(.*)$/m )?.[1];
            return {
                name,
                eventNode: eventNode || '',
                hasMouseButtons: hasBit( keyBitmap, 0x110 ),
                hasPrintScreen: hasBit( keyBitmap, KEY_SYSRQ ),
            };
        })
        .filter( device => device.eventNode && ( device.hasMouseButtons || device.hasPrintScreen ) );
}

function isReadable( path: string ): boolean {
    try {
        fs.accessSync( path, fs.constants.R_OK );
        return true;
    } catch {
        return false;
    }
}

export function getEvdevStatus(): EvdevStatus {

    const devices = listInputDevices();
    const mice = devices.filter( device => device.hasMouseButtons );
    const keyboards = devices.filter( device => device.hasPrintScreen );

    return {
        mice: {
            total: mice.length,
            readable: mice.filter( device => isReadable(`/dev/input/${device.eventNode}`) ).length,
        },
        keyboards: {
            total: keyboards.length,
            readable: keyboards.filter( device => isReadable(`/dev/input/${device.eventNode}`) ).length,
        },
    };
}

export class EvdevInput extends EventEmitter {

    private readers = new Map< string, ChildProcess >();
    private modifiers = { alt: false, ctrl: false, shift: false, meta: false };
    private watcher: fs.FSWatcher | undefined;
    private rescanTimer: NodeJS.Timeout | undefined;
    private running = false;

    // struct input_event: struct timeval (2 longs), u16 type, u16 code, s32 value
    private readonly eventSize = process.arch.includes('64') ? 24 : 16;

    get providesMouseButtons(): boolean {
        return [ ...this.readers.keys() ].some( key => key.startsWith('mouse:') );
    }

    get providesPrintScreen(): boolean {
        return [ ...this.readers.keys() ].some( key => key.startsWith('keyboard:') );
    }

    start(): boolean {

        if ( this.running ) return true;
        this.running = true;

        this.scanDevices();

        // Devices plugged in later (and udev permission changes) show up in /dev/input
        try {
            this.watcher = fs.watch( '/dev/input', () => {
                clearTimeout( this.rescanTimer );
                this.rescanTimer = setTimeout( () => this.scanDevices(), 1000 );
            });
        } catch {}

        return this.readers.size > 0;
    }

    stop() {
        this.running = false;
        clearTimeout( this.rescanTimer );
        this.watcher?.close();
        this.watcher = undefined;
        this.readers.forEach( reader => reader.kill() );
        this.readers.clear();
    }

    scanDevices() {

        if ( !this.running ) return;

        for ( const device of listInputDevices() ) {

            const path = `/dev/input/${device.eventNode}`;
            const kind = device.hasMouseButtons ? 'mouse' : 'keyboard';
            const key = `${kind}:${device.eventNode}`;

            if ( this.readers.has( key ) || !isReadable( path ) ) continue;

            this.openDevice( key, path, device.name );
        }
    }

    private openDevice( key: string, path: string, name: string ) {

        const reader = spawn( 'cat', [ path ], { stdio: [ 'ignore', 'pipe', 'ignore' ] } );
        let pending = Buffer.alloc( 0 );

        reader.stdout?.on( 'data', ( chunk: Buffer ) => {

            pending = pending.length ? Buffer.concat([ pending, chunk ]) : chunk;

            const complete = pending.length - ( pending.length % this.eventSize );
            for ( let offset = 0; offset < complete; offset += this.eventSize )
                this.handleEvent( pending, offset );

            pending = pending.subarray( complete );
        });

        reader.on( 'exit', () => {
            // Device unplugged or permission revoked
            if ( this.readers.get( key ) === reader )
                this.readers.delete( key );
        });

        reader.on( 'error', error => {
            console.error(`[evdev] Unable to read ${path}:`, error);
            this.readers.delete( key );
        });

        this.readers.set( key, reader );
        console.log(`[evdev] Listening to "${name}" (${path})`);
    }

    private handleEvent( buffer: Buffer, offset: number ) {

        const typeOffset = offset + this.eventSize - 8;
        const type = buffer.readUInt16LE( typeOffset );
        if ( type !== EV_KEY ) return;

        const code = buffer.readUInt16LE( typeOffset + 2 );
        const value = buffer.readInt32LE( typeOffset + 4 ); // 0 released, 1 pressed, 2 repeat

        const modifier = MODIFIERS[ code ];
        if ( modifier ) {
            this.modifiers[ modifier ] = value !== 0;
            return;
        }

        const button = MOUSE_BUTTONS[ code ];
        if ( button && value !== 2 ) {
            const { x, y } = getCursorPoint();
            this.emit( value === 1 ? 'mousedown' : 'mouseup', {
                button,
                clicks: 1,
                x,
                y,
                altKey: this.modifiers.alt,
                ctrlKey: this.modifiers.ctrl,
                shiftKey: this.modifiers.shift,
                metaKey: this.modifiers.meta,
                source: 'evdev',
            });
            return;
        }

        if ( code === KEY_SYSRQ && value !== 2 ) {
            this.emit( value === 1 ? 'keydown' : 'keyup', {
                keycode: UIOHOOK_PRINT_SCREEN,
                altKey: this.modifiers.alt,
                ctrlKey: this.modifiers.ctrl,
                shiftKey: this.modifiers.shift,
                metaKey: this.modifiers.meta,
                source: 'evdev',
            });
        }
    }
}
