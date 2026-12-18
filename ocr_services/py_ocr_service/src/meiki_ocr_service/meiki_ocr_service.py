"""
meikiocr (https://github.com/rtr46/meikiocr): local OCR for Japanese text rendered by video games.

It detects text lines and recognizes them with two small ONNX models, which are downloaded from
Hugging Face on first use and cached.
"""

import threading
from typing import List, Optional, Sequence, Tuple

import cv2
import numpy as np
from PIL import Image

from ocr_service_pb2 import Box, RecognizeDefaultResponse, Result, TextLine, Vertex


def make_box( x1: float, y1: float, x2: float, y2: float ) -> Box:
    x1, y1, x2, y2 = int( round(x1) ), int( round(y1) ), int( round(x2) ), int( round(y2) )
    return Box(
        top_left= Vertex( x=x1, y=y1 ),
        top_right= Vertex( x=x2, y=y1 ),
        bottom_right= Vertex( x=x2, y=y2 ),
        bottom_left= Vertex( x=x1, y=y2 ),
    )


def box_bounds( box: Box, width: int, height: int ) -> Optional[ Tuple[int, int, int, int] ]:
    xs = [ box.top_left.x, box.top_right.x, box.bottom_right.x, box.bottom_left.x ]
    ys = [ box.top_left.y, box.top_right.y, box.bottom_right.y, box.bottom_left.y ]
    x1, y1 = max( 0, min(xs) ), max( 0, min(ys) )
    x2, y2 = min( width, max(xs) ), min( height, max(ys) )
    if x2 - x1 < 2 or y2 - y1 < 2:
        return None
    return x1, y1, x2, y2


def line_to_result( line: dict, offset_x: int, offset_y: int, result_id: str ) -> Optional[ Result ]:
    """Converts one meikiocr line ({'text', 'chars': [{'char', 'bbox', 'conf'}], 'is_vertical'})."""

    text = ( line.get('text') or '' ).strip()
    chars = line.get('chars') or []
    if not text or not chars:
        return None

    # meikiocr reports character boxes; the line box is their union
    x1 = min( c['bbox'][0] for c in chars ) + offset_x
    y1 = min( c['bbox'][1] for c in chars ) + offset_y
    x2 = max( c['bbox'][2] for c in chars ) + offset_x
    y2 = max( c['bbox'][3] for c in chars ) + offset_y
    box = make_box( x1, y1, x2, y2 )

    scores = [ float( c.get('conf', 0) ) for c in chars ]

    return Result(
        id= result_id,
        text_lines= [ TextLine( content= text, box= box ) ],
        box= box,
        is_vertical= bool( line.get('is_vertical') ),
        recognition_score= sum( scores ) / len( scores ),
        recognition_state= 'RECOGNIZED',
    )


class MeikiOcrService:

    def __init__( self ) -> None:
        self.ocr = None
        self.lock = threading.Lock()

    def init( self ):
        # Imported here so the service still starts if meikiocr isn't installed
        from meikiocr import MeikiOCR
        self.ocr = MeikiOCR()
        print( f'MeikiOCR initialized on {self.ocr.active_provider}' )

    def recognize(
        self,
        image: Image.Image,
        request_id: str,
        boxes: Sequence[ Box ] = (),
        det_threshold: float = 0.5,
        rec_threshold: float = 0.1,
    ) -> RecognizeDefaultResponse:

        with self.lock:
            if not self.ocr:
                self.init()

            bgr_image = cv2.cvtColor( np.array( image.convert('RGB') ), cv2.COLOR_RGB2BGR )
            height, width = bgr_image.shape[:2]

            # Whole image, or the given regions (each region is recognized on its own)
            regions: List[ Tuple[int, int, np.ndarray] ] = []
            if boxes:
                for box in boxes:
                    bounds = box_bounds( box, width, height )
                    if bounds:
                        x1, y1, x2, y2 = bounds
                        regions.append( ( x1, y1, bgr_image[ y1:y2, x1:x2 ] ) )
            else:
                regions.append( ( 0, 0, bgr_image ) )

            results: List[ Result ] = []
            for offset_x, offset_y, region in regions:
                lines = self.ocr.run_ocr(
                    region,
                    det_threshold= det_threshold,
                    rec_threshold= rec_threshold
                )
                for line in lines:
                    result = line_to_result( line, offset_x, offset_y, str( len(results) ) )
                    if result:
                        results.append( result )

        return RecognizeDefaultResponse(
            context_resolution= { 'width': width, 'height': height },
            id= request_id,
            results= results,
        )
