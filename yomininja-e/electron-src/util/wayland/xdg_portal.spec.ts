import { resolveSessionBusAddress } from './xdg_portal';

describe('resolveSessionBusAddress', () => {

    const originalAddress = process.env.DBUS_SESSION_BUS_ADDRESS;
    const originalRuntimeDir = process.env.XDG_RUNTIME_DIR;

    afterEach( () => {
        process.env.DBUS_SESSION_BUS_ADDRESS = originalAddress;
        process.env.XDG_RUNTIME_DIR = originalRuntimeDir;
    });

    it('rewrites unix paths to the net based socket form', () => {
        process.env.DBUS_SESSION_BUS_ADDRESS = 'unix:path=/run/user/1000/bus';
        expect( resolveSessionBusAddress() ).toBe('unix:socket=/run/user/1000/bus');
    });

    it('rewrites abstract sockets with a leading NUL byte', () => {
        process.env.DBUS_SESSION_BUS_ADDRESS = 'unix:abstract=/tmp/dbus-AbC123,guid=0123456789abcdef';
        expect( resolveSessionBusAddress() ).toBe('unix:socket=\u0000/tmp/dbus-AbC123');
    });

    it('unescapes %XX sequences and keeps other transports', () => {
        process.env.DBUS_SESSION_BUS_ADDRESS = 'unix:path=/tmp/my%20bus;tcp:host=localhost,port=1234';
        expect( resolveSessionBusAddress() ).toBe('unix:socket=/tmp/my bus;tcp:host=localhost,port=1234');
    });

    it('falls back to the runtime directory', () => {
        delete process.env.DBUS_SESSION_BUS_ADDRESS;
        process.env.XDG_RUNTIME_DIR = '/run/user/1000';
        expect( resolveSessionBusAddress() ).toBe('unix:socket=/run/user/1000/bus');
    });
});
