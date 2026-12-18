"""Edit the encrypted admin markup or rotate its dedicated password offline."""
import argparse
import base64
import getpass
import hashlib
import os
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

PAGE = Path(__file__).resolve().parents[1] / 'admin.html'
MARKER = '<script id="adminContent" type="application/octet-stream">'


def cipher(password, salt):
    return AESGCM(hashlib.pbkdf2_hmac('sha256', password.encode(), salt, 600_000, 32))


def seal(markup, password):
    salt, iv = os.urandom(16), os.urandom(12)
    ciphertext = cipher(password, salt).encrypt(iv, markup.encode(), None)
    return base64.b64encode(salt + iv + ciphertext).decode('ascii')


def open_page(payload, password):
    data = base64.b64decode(payload, validate=True)
    return cipher(password, data[:16]).decrypt(data[16:28], data[28:], None).decode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='action', required=True)
    sub.add_parser('extract').add_argument('path', type=Path)
    sub.add_parser('update').add_argument('path', type=Path)
    sub.add_parser('rotate')
    args = parser.parse_args()
    source = PAGE.read_text(encoding='utf-8')
    before, content = source.split(MARKER)
    payload, after = content.split('</script>', 1)
    password = getpass.getpass('現在の専用パスワード　')
    try:
        markup = open_page(payload.strip(), password)
    except InvalidTag:
        raise SystemExit('パスワードまたは暗号化データを確認してください。')
    if args.action == 'extract':
        with args.path.open('x', encoding='utf-8') as file:
            file.write(markup)
        return
    if args.action == 'update':
        markup = args.path.read_text(encoding='utf-8')
        if 'id="logout"' not in markup or 'id="library"' not in markup:
            raise SystemExit('管理画面の本文を指定してください。')
    else:
        password = getpass.getpass('新しい専用パスワード（16文字以上）　')
        if len(password) < 16 or password != getpass.getpass('もう一度入力　'):
            raise SystemExit('パスワードを変更しませんでした。')
    new = seal(markup, password)
    PAGE.write_text(before + MARKER + '\n' + new + '\n    </script>' + after, encoding='utf-8')


if __name__ == '__main__':
    main()
