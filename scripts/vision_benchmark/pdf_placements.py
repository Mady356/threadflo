"""Optional bundled pdfplumber helper. Image geometry only: never extracts text."""
import json
import sys
import pdfplumber

with pdfplumber.open(sys.argv[1]) as pdf:
    if len(pdf.pages)>200:raise ValueError('Page limit')
    output=[]
    for page in pdf.pages:
        output.append({'page':page.page_number,'width':page.width,'height':page.height,
          'images':[{'object_id':str(getattr(im.get('stream'),'objid','')),
            'bbox':[im['x0'],im['top'],im['x1']-im['x0'],im['bottom']-im['top']]}
            for im in page.images]})
        page.close()
    print(json.dumps(output))
