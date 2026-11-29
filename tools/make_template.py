"""Membuat template/gdrive-stremio-template.xlsx dari definisi di apps-script/Code.gs.
Jalankan:  python3 tools/make_template.py
Header sheet diambil dari Code.gs supaya selalu sama dengan yang dipakai scanner."""
import re, pathlib
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.comments import Comment

root = pathlib.Path(__file__).resolve().parent.parent
code = (root / 'apps-script' / 'Code.gs').read_text(encoding='utf-8')

def array_const(name):
    m = re.search(r"var %s = \[(.*?)\];" % name, code, re.S)
    return re.findall(r"'([^']*)'", m.group(1))

TITLE_COLS = array_const('TITLE_COLS')
FILE_COLS = array_const('FILE_COLS')
cfg_block = re.search(r"var CONFIG_ROWS = \[(.*?)\n\];", code, re.S).group(1)
CONFIG_ROWS = re.findall(r"\['([A-Z_]+)', '(.*?)'\]", cfg_block)
SKIPPED_COLS = ['fileId', 'name', 'path', 'reason']

ARIAL = 'Arial'
head_font = Font(name=ARIAL, bold=True, color='FFFFFF')
head_fill = PatternFill('solid', fgColor='1F3864')
input_fill = PatternFill('solid', fgColor='FFFF00')
body = Font(name=ARIAL)

wb = Workbook()
def make(name, cols, widths=None):
    ws = wb.create_sheet(name)
    for i, c in enumerate(cols, 1):
        cell = ws.cell(row=1, column=i, value=c)
        cell.font, cell.fill = head_font, head_fill
        ws.column_dimensions[cell.column_letter].width = (widths or {}).get(c, max(12, len(c) + 4))
    ws.freeze_panes = 'A2'
    return ws

# Urutan: Titles, Files, Skipped, Config (scanner membuat sheet lain sendiri saat dibutuhkan)
wb.remove(wb.active)
titles = make('Titles', TITLE_COLS, {'key': 34, 'guess_title': 28, 'name': 28, 'overview': 40, 'poster': 24, 'backdrop': 24, 'override': 22, 'applied_override': 22, 'checked_at': 22})
t_override = TITLE_COLS.index('override') + 1
titles.cell(row=1, column=t_override).fill = PatternFill('solid', fgColor='BF9000')
titles.cell(row=1, column=t_override).comment = Comment(
    'Isi untuk memperbaiki judul: tmdb:tv:1396, tmdb:movie:27205, anilist:154587, atau none. '
    'Lalu menu Drive Addon > Terapkan override & publish.', 'template')
make('Files', FILE_COLS, {'fileId': 36, 'drive': 14, 'name': 50, 'key': 34})
make('Skipped', SKIPPED_COLS, {'fileId': 36, 'name': 50, 'path': 40, 'reason': 36})

cfg = wb.create_sheet('Config')
for i, (c, w) in enumerate([('key', 24), ('value', 44), ('keterangan', 90)], 1):
    cell = cfg.cell(row=1, column=i, value=c)
    cell.font, cell.fill = head_font, head_fill
    cfg.column_dimensions[cell.column_letter].width = w
for r, (key, desc) in enumerate(CONFIG_ROWS, 2):
    cfg.cell(row=r, column=1, value=key).font = Font(name=ARIAL, bold=True)
    v = cfg.cell(row=r, column=2); v.fill = input_fill; v.font = Font(name=ARIAL, color='0000FF')
    v.alignment = Alignment(wrap_text=False)
    d = cfg.cell(row=r, column=3, value=desc); d.font = body
cfg.freeze_panes = 'A2'

# Legenda (kolom E; scanner hanya membaca kolom A:B sehingga aman)
legend = [
    'CARA PAKAI',
    'Isi kolom "value" yang berwarna kuning. Yang WAJIB: TMDB_KEY dan DRIVES.',
    'Contoh DRIVES:  Film=0ABcdefGHIJ, Serial=0AKlmnoPQRS  (label=ID Shared Drive)',
    'Kolom value kosong = memakai Script Properties (jika ada), lalu nilai bawaan.',
    'TMDB_KEY dan CF_API_TOKEN bersifat RAHASIA: jangan bagikan atau publikasikan sheet ini.',
    'Titles, Files, Skipped diisi otomatis oleh scanner. Jangan menambah baris contoh di sana.',
    'Sheet Raw, State, AnimeKeys, Status dibuat otomatis oleh scanner.',
]
cfg.column_dimensions['E'].width = 95
for i, line in enumerate(legend, 1):
    c = cfg.cell(row=i, column=5, value=line)
    c.font = Font(name=ARIAL, bold=(i == 1))

out = root / 'template' / 'gdrive-stremio-template.xlsx'
wb.save(out)
print('ditulis', out, '| Titles', len(TITLE_COLS), 'kolom | Files', len(FILE_COLS), '| Config', len(CONFIG_ROWS), 'baris')
