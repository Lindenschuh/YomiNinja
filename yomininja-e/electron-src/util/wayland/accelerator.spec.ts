import { electronAcceleratorToXdgTrigger } from './accelerator';

describe('electronAcceleratorToXdgTrigger', () => {

    it('converts the default hotkeys', () => {
        expect( electronAcceleratorToXdgTrigger('Alt+S') ).toBe('ALT+s');
        expect( electronAcceleratorToXdgTrigger('Ctrl+Shift+M') ).toBe('CTRL+SHIFT+m');
    });

    it('normalizes modifier names and order', () => {
        expect( electronAcceleratorToXdgTrigger('Shift+CommandOrControl+F9') ).toBe('CTRL+SHIFT+F9');
        expect( electronAcceleratorToXdgTrigger('Super+Alt+1') ).toBe('ALT+LOGO+1');
    });

    it('converts named and punctuation keys to keysym names', () => {
        expect( electronAcceleratorToXdgTrigger('Ctrl+PageDown') ).toBe('CTRL+Page_Down');
        expect( electronAcceleratorToXdgTrigger('Alt+,') ).toBe('ALT+comma');
        expect( electronAcceleratorToXdgTrigger('Ctrl++') ).toBe('CTRL+plus');
        expect( electronAcceleratorToXdgTrigger('Shift+num5') ).toBe('SHIFT+KP_5');
        expect( electronAcceleratorToXdgTrigger('PrintScreen') ).toBe('Print');
    });

    it('rejects mouse buttons and invalid accelerators', () => {
        expect( electronAcceleratorToXdgTrigger('Mouse 4') ).toBeUndefined();
        expect( electronAcceleratorToXdgTrigger('Alt+S+D') ).toBeUndefined();
        expect( electronAcceleratorToXdgTrigger('Ctrl') ).toBeUndefined();
        expect( electronAcceleratorToXdgTrigger('') ).toBeUndefined();
    });
});
