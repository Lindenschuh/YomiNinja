/*
 * Grants the logged-in user read access to input devices through a udev rule.
 *
 * "uaccess" gives access only to the user of the active local session (the same mechanism
 * that grants access to sound cards and webcams), unlike adding the user to the "input"
 * group, which would give every process permanent access to all devices.
 *
 * Mice: needed for mouse button hotkeys. Keyboards: optional, needed for "OCR on Print Screen".
 * Note that keyboard access lets any program of the logged-in user read keystrokes.
 */

import { execFile } from 'child_process';
import fs from 'fs';
import { commandExists } from './commands';

export const UDEV_RULE_PATH = '/etc/udev/rules.d/70-yomininja-input.rules';

export type InputAccessLevel = 'none' | 'mice' | 'mice_and_keyboards';

export function buildUdevRule( level: Exclude< InputAccessLevel, 'none' > ): string {
    const lines = [
        '# Installed by YomiNinja: lets the logged-in user read mouse buttons on Wayland (mouse hotkeys).',
        '# Remove this file to revoke the access.',
        'SUBSYSTEM=="input", KERNEL=="event*", ENV{ID_INPUT_MOUSE}=="1", TAG+="uaccess"',
    ];

    if ( level === 'mice_and_keyboards' ) {
        lines.push(
            '# Keyboards, for "OCR on Print Screen". Allows programs of the logged-in user to read keystrokes.',
            'SUBSYSTEM=="input", KERNEL=="event*", ENV{ID_INPUT_KEYBOARD}=="1", TAG+="uaccess"',
        );
    }

    return lines.join('\n') + '\n';
}

export function getInstalledAccessLevel(): InputAccessLevel {
    try {
        const content = fs.readFileSync( UDEV_RULE_PATH, 'utf8' );
        if ( content.includes('ID_INPUT_KEYBOARD') ) return 'mice_and_keyboards';
        if ( content.includes('ID_INPUT_MOUSE') ) return 'mice';
    } catch {}
    return 'none';
}

/**
 * Installs (or removes, with 'none') the udev rule. Asks for the administrator password
 * through polkit (pkexec), then reloads the rules so access applies without logging out.
 */
export async function setInputAccessLevel( level: InputAccessLevel ): Promise< void > {

    if ( !commandExists('pkexec') )
        throw new Error('pkexec (polkit) is not installed');

    const commands = [ 'set -e' ];

    if ( level === 'none' ) {
        commands.push(`rm -f '${UDEV_RULE_PATH}'`);
    } else {
        // The rule is embedded in the privileged script itself: going through a temporary
        // file would let another process swap its content before root installs it
        commands.push(
            `cat > '${UDEV_RULE_PATH}.tmp' <<'YOMININJA_RULE_EOF'`,
            buildUdevRule( level ).trimEnd(),
            'YOMININJA_RULE_EOF',
            `chmod 0644 '${UDEV_RULE_PATH}.tmp'`,
            `mv -f '${UDEV_RULE_PATH}.tmp' '${UDEV_RULE_PATH}'`,
        );
    }

    commands.push(
        'udevadm control --reload-rules',
        'udevadm trigger --subsystem-match=input --action=change',
        'udevadm settle --timeout=5 || true',
    );

    await new Promise< void >( ( resolve, reject ) => {
        execFile(
            'pkexec',
            [ 'sh', '-c', commands.join('\n') ],
            { timeout: 5 * 60_000 },
            ( error, _stdout, stderr ) => {
                if ( !error ) return resolve();
                // 126: authentication dismissed, 127: not authorized
                const code = ( error as any ).code;
                if ( code === 126 || code === 127 )
                    return reject( new Error('Authorization was cancelled') );
                reject( new Error( stderr?.toString().trim() || error.message ) );
            }
        );
    });
}
