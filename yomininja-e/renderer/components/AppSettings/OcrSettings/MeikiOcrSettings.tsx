import { Box, Link, Typography } from "@mui/material";
import { MeikiOcrEngineSettings } from "../../../../electron-src/@core/infra/ocr/meiki_ocr.adapter/meiki_ocr_settings";
import CommonOcrSettings from "./CommonOcrSettings";
import { ipcRenderer } from "../../../utils/ipc-renderer";

type MeikiOcrSettingsProps = {
    ocrEngineSettings: MeikiOcrEngineSettings;
};

const projectLink = 'https://github.com/rtr46/meikiocr';

export default function MeikiOcrSettings( props: MeikiOcrSettingsProps ) {

    const { ocrEngineSettings } = props;

    return (
        <Box sx={{ flexGrow: 1, margin: 1, }}>

            <Typography component="div" fontSize='1.0rem' mt={1} mb={4}>
                Fast and accurate for Japanese text in video games. Operates entirely offline
                (its models are downloaded once, on first use). Not suited for handwriting or photos.
                <br/>
                <Link href="#"
                    title={ projectLink }
                    onClick={ () => ipcRenderer.invoke( 'open_link', projectLink ) }
                    style={{ textDecoration: 'none' }}
                >
                    meikiocr on GitHub
                </Link>
            </Typography>

            <CommonOcrSettings ocrEngineSettings={ ocrEngineSettings } />

        </Box>
    );
}
