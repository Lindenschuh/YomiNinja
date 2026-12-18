import { OcrResult } from "../../../domain/ocr_result/ocr_result";
import { OcrAdapter, OcrAdapterStatus, OcrEngineSettingsOptions, OcrRecognitionInput, TextRecognitionModel, UpdateOcrAdapterSettingsOutput } from "../../../application/adapters/ocr.adapter";
import { OcrResultScalable } from "../../../domain/ocr_result_scalable/ocr_result_scalable";
import { MeikiOcrEngineSettings, getMeikiOcrDefaultSettings, meikiOcrAdapterName } from "./meiki_ocr_settings";
import { pyOcrService } from "../ocr_services/py_ocr_service/_temp_index";

/**
 * meikiocr (https://github.com/rtr46/meikiocr): fast, local OCR for Japanese text in video games.
 * Runs in the Python OCR service; its ONNX models are downloaded from Hugging Face on first use.
 */
export class MeikiOcrAdapter implements OcrAdapter< MeikiOcrEngineSettings > {

    static _name: string = meikiOcrAdapterName;
    public readonly name: string = MeikiOcrAdapter._name;

    private readonly ocrEngineName = 'MeikiOCR';
    private idCounter: number = 0;
    private recognitionCallOnHold: OcrRecognitionInput | undefined;

    get status(): OcrAdapterStatus {
        return pyOcrService.status;
    }

    initialize() {}

    async recognize( input: OcrRecognitionInput ): Promise< OcrResultScalable | null > {

        // Only the latest request matters (e.g. repeated hotkey presses)
        if ( this.status === OcrAdapterStatus.Processing ) {
            this.recognitionCallOnHold = input;
            return null;
        }
        this.recognitionCallOnHold = undefined;

        this.idCounter++;

        let result: OcrResult | null = null;
        try {
            result = await pyOcrService.recognize({
                id: this.idCounter.toString() + this.name,
                image: input.imageBuffer,
                languageCode: 'ja',
                ocrEngine: this.ocrEngineName,
            });
        } catch ( error ) {
            console.error( error );
        }

        if ( this.recognitionCallOnHold )
            return await this.recognize( this.recognitionCallOnHold );

        if ( !result ) return null;

        const resultScalable = OcrResultScalable.createFromOcrResult( result );
        resultScalable.ocr_engine_name = this.name;
        resultScalable.language = input.language;

        return resultScalable;
    }

    async getSupportedLanguages(): Promise< string[] > {
        return [ 'ja-JP' ];
    }

    async getSupportedModels(): Promise< TextRecognitionModel[] > {
        return [];
    }

    async updateSettings(
        settingsUpdate: MeikiOcrEngineSettings,
        oldSettings?: MeikiOcrEngineSettings
    ): Promise< UpdateOcrAdapterSettingsOutput< MeikiOcrEngineSettings > > {
        // No engine specific settings: preprocessing is applied before recognition
        return {
            settings: settingsUpdate,
            restart: false
        };
    }

    getDefaultSettings(): MeikiOcrEngineSettings {
        return getMeikiOcrDefaultSettings();
    }

    getSettingsOptions(): OcrEngineSettingsOptions {
        throw new Error('MeikiOcrAdapter.getSettingsOptions() not implemented');
    }

    restart( callback: () => void ): void {
        // Shares the Python OCR service, which restarts itself when needed
        callback();
    }
}
