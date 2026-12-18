/*
 * Converts Electron accelerators (e.g. "Ctrl+Shift+M") into the XDG shortcut
 * format used by the GlobalShortcuts portal (e.g. "CTRL+SHIFT+m").
 * Spec: https://specifications.freedesktop.org/shortcuts-spec/latest/
 */

const MODIFIERS: Record< string, string > = {
    command: 'LOGO',
    cmd: 'LOGO',
    super: 'LOGO',
    meta: 'LOGO',
    control: 'CTRL',
    ctrl: 'CTRL',
    commandorcontrol: 'CTRL',
    cmdorctrl: 'CTRL',
    alt: 'ALT',
    option: 'ALT',
    altgr: 'ALT',
    shift: 'SHIFT',
};

const KEYS: Record< string, string > = {
    plus: 'plus',
    space: 'space',
    tab: 'Tab',
    capslock: 'Caps_Lock',
    numlock: 'Num_Lock',
    scrolllock: 'Scroll_Lock',
    backspace: 'BackSpace',
    delete: 'Delete',
    insert: 'Insert',
    return: 'Return',
    enter: 'Return',
    up: 'Up',
    down: 'Down',
    left: 'Left',
    right: 'Right',
    home: 'Home',
    end: 'End',
    pageup: 'Page_Up',
    pagedown: 'Page_Down',
    escape: 'Escape',
    esc: 'Escape',
    printscreen: 'Print',
    volumeup: 'XF86AudioRaiseVolume',
    volumedown: 'XF86AudioLowerVolume',
    volumemute: 'XF86AudioMute',
    medianexttrack: 'XF86AudioNext',
    mediaprevioustrack: 'XF86AudioPrev',
    mediastop: 'XF86AudioStop',
    mediaplaypause: 'XF86AudioPlay',
    numdec: 'KP_Decimal',
    numadd: 'KP_Add',
    numsub: 'KP_Subtract',
    nummult: 'KP_Multiply',
    numdiv: 'KP_Divide',
    ',': 'comma',
    '.': 'period',
    '/': 'slash',
    ';': 'semicolon',
    "'": 'apostrophe',
    '[': 'bracketleft',
    ']': 'bracketright',
    '\\': 'backslash',
    '-': 'minus',
    '=': 'equal',
    '`': 'grave',
};

const MODIFIER_ORDER = [ 'CTRL', 'ALT', 'SHIFT', 'NUM', 'LOGO' ];

export function electronAcceleratorToXdgTrigger( accelerator: string ): string | undefined {

    if ( !accelerator ) return;

    // "Ctrl++" means Ctrl and the plus key
    const parts = accelerator
        .replace( /\+\+$/, '+Plus' )
        .split('+')
        .map( part => part.trim() )
        .filter( Boolean );

    const modifiers = new Set< string >();
    let key: string | undefined;

    for ( const part of parts ) {

        const lower = part.toLowerCase();

        if ( lower in MODIFIERS ) {
            modifiers.add( MODIFIERS[ lower ] );
            continue;
        }

        // Only one non-modifier key is allowed
        if ( key ) return;

        if ( lower in KEYS )
            key = KEYS[ lower ];

        else if ( /^f([1-9]|1[0-9]|2[0-4])$/.test( lower ) )
            key = lower.toUpperCase();

        else if ( /^num[0-9]$/.test( lower ) )
            key = `KP_${lower.slice(3)}`;

        else if ( /^[a-z0-9]$/.test( lower ) )
            key = lower;

        else
            return;
    }

    if ( !key ) return;

    const orderedModifiers = MODIFIER_ORDER.filter( modifier => modifiers.has( modifier ) );

    return [ ...orderedModifiers, key ].join('+');
}
