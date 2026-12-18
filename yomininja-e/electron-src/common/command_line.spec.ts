import { parseCommandLineCommand } from './command_line';

describe('parseCommandLineCommand', () => {

    it('maps flags to remote control commands', () => {
        expect( parseCommandLineCommand([ '/opt/YomiNinja/yomininja', '--ocr' ]) ).toBe('ocr');
        expect( parseCommandLineCommand([ 'yomininja', '--toggle-overlay' ]) ).toBe('toggle-overlay');
        expect( parseCommandLineCommand([ 'yomininja', '--copy-text' ]) ).toBe('copy-text');
    });

    it('supports a specific OCR engine', () => {
        expect( parseCommandLineCommand([ 'yomininja', '--ocr=google-lens' ]) ).toBe('ocr/google-lens');
        expect( parseCommandLineCommand([ 'yomininja', '--ocr=mangaocr' ]) ).toBe('ocr/mangaocr');
        expect( parseCommandLineCommand([ 'yomininja', '--ocr=meikiocr' ]) ).toBe('ocr/meikiocr');
    });

    it('falls back to the selected engine for unknown engines', () => {
        expect( parseCommandLineCommand([ 'yomininja', '--ocr=unknown' ]) ).toBe('ocr');
    });

    it('ignores unrelated arguments', () => {
        expect( parseCommandLineCommand([ 'yomininja', '--systemStartup', 'constructor', '--no-sandbox' ]) ).toBeUndefined();
        expect( parseCommandLineCommand([]) ).toBeUndefined();
    });
});
