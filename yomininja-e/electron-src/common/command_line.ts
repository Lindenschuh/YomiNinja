/*
 * Commands accepted on the command line, forwarded to the running instance.
 * e.g. `yomininja --ocr` or `yomininja --ocr=google-lens`
 *
 * Wayland compositors don't let apps grab keys freely, but every desktop lets users bind
 * a key to a command, so this works everywhere (Sway, GNOME without the portal, etc.).
 * Commands map to the remote control API paths ( /remote-control/<command> ).
 */

const commandLineFlags: Record< string, string > = {
    '--ocr': 'ocr',
    '--toggle-overlay': 'toggle-overlay',
    '--show-overlay': 'show-overlay',
    '--hide-overlay': 'hide-overlay',
    '--copy-text': 'copy-text',
    '--toggle-movable-overlay': 'toggle-movable-overlay',
};

// Same engine names as the remote control API ( /remote-control/ocr/<engine> )
const commandLineEngines = [ 'google-lens', 'cloud-vision', 'paddleocr', 'mangaocr', 'meikiocr', 'apple-vision' ];

export function parseCommandLineCommand( argv: string[] ): string | undefined {

    for ( const arg of argv ) {

        const [ flag, value ] = arg.split('=');

        if ( flag === '--ocr' && value && commandLineEngines.includes( value ) )
            return `ocr/${value}`;

        if ( Object.prototype.hasOwnProperty.call( commandLineFlags, flag ) )
            return commandLineFlags[ flag ];
    }
}
