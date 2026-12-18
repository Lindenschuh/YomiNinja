import { buildUdevRule } from './input_permissions';

describe( 'input access udev rule', () => {

    it( 'grants access to mice only through uaccess', () => {
        const rule = buildUdevRule( 'mice' );
        expect( rule ).toContain( 'ENV{ID_INPUT_MOUSE}=="1", TAG+="uaccess"' );
        expect( rule ).not.toContain( 'ID_INPUT_KEYBOARD' );
        expect( rule ).not.toMatch( /GROUP|MODE/ );
    });

    it( 'adds keyboards when Print Screen access is requested', () => {
        expect( buildUdevRule( 'mice_and_keyboards' ) )
            .toContain( 'ENV{ID_INPUT_KEYBOARD}=="1", TAG+="uaccess"' );
    });
});
