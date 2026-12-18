import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { EvdevInput, listInputDevices } from './evdev_input';

jest.mock( 'electron', () => ({ screen: { getCursorScreenPoint: () => ({ x: 1, y: 2 }) } }) );

const is64Bit = process.arch.includes('64');
const EVENT_SIZE = is64Bit ? 24 : 16;

function inputEvent( type: number, code: number, value: number ): Buffer {
    const buffer = Buffer.alloc( EVENT_SIZE );
    const offset = EVENT_SIZE - 8;
    buffer.writeUInt16LE( type, offset );
    buffer.writeUInt16LE( code, offset + 2 );
    buffer.writeInt32LE( value, offset + 4 );
    return buffer;
}

const PROC_DEVICES = `I: Bus=0003 Vendor=046d Product=c539 Version=0111
N: Name="Logitech USB Receiver"
H: Handlers=mouse0 event3
B: EV=17
B: KEY=1f0000 0 0 0 0

I: Bus=0003 Vendor=1532 Product=0084 Version=0111
N: Name="Keyboard"
H: Handlers=sysrq kbd leds event4
B: EV=120013
B: KEY=1000000000007 ff9f207ac14057ff febeffdfffefffff fffffffffffffffe

I: Bus=0019 Vendor=0000 Product=0000 Version=0000
N: Name="HD-Audio Generic HDMI/DP,pcm=3"
H: Handlers=event7
B: EV=21
`;

describe('listInputDevices', () => {

    ( is64Bit ? it : it.skip )('finds mice and keyboards with a Print Screen key', () => {
        const devices = listInputDevices( PROC_DEVICES );
        expect( devices ).toEqual([
            { name: 'Logitech USB Receiver', eventNode: 'event3', hasMouseButtons: true, hasPrintScreen: false },
            { name: 'Keyboard', eventNode: 'event4', hasMouseButtons: false, hasPrintScreen: true },
        ]);
    });
});

describe('EvdevInput', () => {

    it('emits mouse buttons with uiohook numbering', () => {
        const input = new EvdevInput();
        const events: any[] = [];
        input.on( 'mousedown', e => events.push([ 'down', e.button ]) );
        input.on( 'mouseup', e => events.push([ 'up', e.button ]) );

        const handle = ( buffer: Buffer ) => ( input as any ).handleEvent( buffer, 0 );
        handle( inputEvent( 1, 0x113, 1 ) ); // BTN_SIDE pressed
        handle( inputEvent( 1, 0x113, 0 ) ); // released
        handle( inputEvent( 1, 0x114, 1 ) ); // BTN_EXTRA pressed
        handle( inputEvent( 2, 0, 5 ) );     // EV_REL motion, ignored

        expect( events ).toEqual([ [ 'down', 4 ], [ 'up', 4 ], [ 'down', 5 ] ]);
    });

    it('only emits Print Screen from keyboards, with modifier state', () => {
        const input = new EvdevInput();
        const events: any[] = [];
        input.on( 'keydown', e => events.push( e ) );
        input.on( 'keyup', e => events.push( e ) );

        const handle = ( buffer: Buffer ) => ( input as any ).handleEvent( buffer, 0 );
        handle( inputEvent( 1, 30, 1 ) );  // KEY_A, never emitted
        handle( inputEvent( 1, 56, 1 ) );  // Left Alt down
        handle( inputEvent( 1, 99, 1 ) );  // Print Screen down
        handle( inputEvent( 1, 99, 2 ) );  // auto repeat, ignored
        handle( inputEvent( 1, 56, 0 ) );  // Left Alt up
        handle( inputEvent( 1, 99, 0 ) );  // Print Screen up

        expect( events.map( e => [ e.keycode, e.altKey ] ) ).toEqual([ [ 3639, true ], [ 3639, false ] ]);
    });

    ( process.platform === 'linux' ? it : it.skip )('reads events from a device through a pipe', async () => {

        const fifoPath = path.join( os.tmpdir(), `yomininja-evdev-test-${process.pid}` );
        execFileSync( 'mkfifo', [ fifoPath ] );

        const input = new EvdevInput();
        const buttons: number[] = [];
        input.on( 'mousedown', e => buttons.push( e.button ) );

        try {
            ( input as any ).openDevice( 'mouse:test', fifoPath, 'Test mouse' );

            // Split an event across writes to exercise the buffering
            const data = Buffer.concat([ inputEvent( 1, 0x110, 1 ), inputEvent( 1, 0x116, 1 ) ]);
            const writer = fs.createWriteStream( fifoPath );
            writer.write( data.subarray( 0, 10 ) );
            await new Promise( resolve => setTimeout( resolve, 50 ) );
            writer.end( data.subarray( 10 ) );

            await new Promise( resolve => setTimeout( resolve, 300 ) );
            expect( buttons ).toEqual([ 1, 4 ]);
        } finally {
            input.stop();
            fs.unlinkSync( fifoPath );
        }
    });
});
