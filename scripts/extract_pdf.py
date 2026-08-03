#!/usr/bin/env python3
import json
import sys

from pypdf import PdfReader


def main():
    pdf_path = sys.argv[1]
    max_chars = int(sys.argv[2])
    reader = PdfReader(pdf_path)
    chunks = []
    length = 0
    truncated = False
    for page in reader.pages:
        text = (page.extract_text() or '').strip()
        if not text:
            continue
        remaining = max_chars - length
        if remaining <= 0:
            truncated = True
            break
        chunks.append(text[:remaining])
        length += min(len(text), remaining)
        if len(text) > remaining:
            truncated = True
            break
    metadata = reader.metadata or {}
    print(json.dumps({
        'title': str(metadata.get('/Title') or '').strip(),
        'text': '\n\n'.join(chunks),
        'truncated': truncated
    }, ensure_ascii=False))


if __name__ == '__main__':
    main()
