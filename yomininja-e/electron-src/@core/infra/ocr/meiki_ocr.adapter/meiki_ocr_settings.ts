import { OcrEngineSettings } from "../../../domain/settings_preset/settings_preset";

// For preventing 'electron-is-dev' issues when testing with jest
export const meikiOcrAdapterName = 'MeikiOcrAdapter';

export interface MeikiOcrEngineSettings extends OcrEngineSettings {};

export function getMeikiOcrDefaultSettings(): MeikiOcrEngineSettings {
    return {
        ocr_adapter_name: meikiOcrAdapterName,
        hotkey: 'Alt+K',
        image_scaling_factor: 1,
        invert_colors: false,
    };
}
