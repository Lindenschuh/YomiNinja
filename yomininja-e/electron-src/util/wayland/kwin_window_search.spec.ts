import { parseKWinWindowMatches } from '../../../gyp_modules/window_management/linux/window_manager_linux_wayland';

jest.mock( 'electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, screen: {} }) );

describe('parseKWinWindowMatches', () => {

    it('parses window titles, including quoted and escaped ones', () => {
        const reply = `([('0_{d29b0e10-4523-4199-9a76-2d86c5dacf23}', 'Wayland support', 'kitty', 100, 0.80000000000000004, {'subtext': <'Activate running window on Desktop 1'>}), ` +
            `('0_{f22ace08-3a82-48de-9ee0-90cb5d0a3566}', "It's a \\"title\\"", 'kitty', 100, 0.8, {})],)`;

        expect( parseKWinWindowMatches( reply ) ).toEqual([
            { matchId: '0_{d29b0e10-4523-4199-9a76-2d86c5dacf23}', title: 'Wayland support' },
            { matchId: '0_{f22ace08-3a82-48de-9ee0-90cb5d0a3566}', title: `It's a "title"` },
        ]);
    });

    it('returns nothing when no window matches', () => {
        expect( parseKWinWindowMatches( '(@a(sssida{sv}) [],)' ) ).toEqual([]);
    });
});
