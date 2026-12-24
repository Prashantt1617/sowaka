import 'dart:convert';
import 'dart:typed_data';

import 'package:archive/archive.dart';
import 'package:xml/xml.dart';

/// Spreadsheets for Suwi, without a spreadsheet library: an Excel workbook
/// read into the CSV text the server takes (as the dashboard's attach.ts
/// reads one), and a table written out as a small workbook to download.
///
/// Cells are sent as their values, not as Excel shows them: a date is always
/// YYYY-MM-DD (a time of day HH:MM), a number is its digits, never
/// 9.87654E+09, and rows keep the numbers the spreadsheet gives them.

class SheetReadError implements Exception {
  const SheetReadError(this.message);
  final String message;
  @override
  String toString() => message;
}

const _maxSheets = 5;

String _two(int n) => n.toString().padLeft(2, '0');

/// A number as its digits (15 significant, as Excel keeps).
String numberText(num v) {
  if (v is int) return '$v';
  if (!v.isFinite) return '';
  final d = double.parse(v.toStringAsPrecision(15));
  if (d == d.truncateToDouble() && d.abs() < 1e15) return d.toInt().toString();
  return d.toString();
}

/// An Excel day number as the server reads a date: YYYY-MM-DD, with HH:MM
/// when it carries a time, or the time alone when it has no date.
String serialDateText(double serial, {bool date1904 = false}) {
  final base = date1904 ? DateTime.utc(1904, 1, 1) : DateTime.utc(1899, 12, 30);
  // Half a minute on: a date cell can sit a few seconds short of midnight.
  final d = base.add(
    Duration(milliseconds: (serial * 86400000).round() + 30000),
  );
  final time = d.hour != 0 || d.minute != 0
      ? '${_two(d.hour)}:${_two(d.minute)}'
      : '';
  if (d.year < 1901) return time.isEmpty ? '00:00' : time;
  final day = '${d.year}-${_two(d.month)}-${_two(d.day)}';
  return time.isEmpty ? day : '$day $time';
}

String csvCell(String t) =>
    RegExp(r'[",\n\r]').hasMatch(t) ? '"${t.replaceAll('"', '""')}"' : t;

/// Excel's built-in date and time formats.
bool _builtInDate(int id) =>
    (id >= 14 && id <= 22) ||
    (id >= 27 && id <= 36) ||
    (id >= 45 && id <= 47) ||
    (id >= 50 && id <= 58);

/// Whether a custom number format shows a date or time: a d, m, y, h or s
/// outside quoted text and [colour] brackets.
bool _dateFormat(String code) {
  final bare = code
      .replaceAll(RegExp(r'"[^"]*"'), '')
      .replaceAll(RegExp(r'\[[^\]]*\]'), '')
      .replaceAll(RegExp(r'\\.'), '');
  if (RegExp('general', caseSensitive: false).hasMatch(bare)) return false;
  return RegExp(r'[dmyhs]', caseSensitive: false).hasMatch(bare);
}

int _columnIndex(String ref) {
  var n = 0;
  for (final c in ref.codeUnits) {
    if (c >= 65 && c <= 90) {
      n = n * 26 + (c - 64);
    } else if (c >= 97 && c <= 122) {
      n = n * 26 + (c - 96);
    } else {
      break;
    }
  }
  return n - 1;
}

String _text(XmlElement? e) => e == null
    ? ''
    : e.descendantElements
          .where(
            (x) => x.name.local == 't' && x.parentElement?.name.local != 'rPh',
          )
          .map((x) => x.innerText)
          .join();

XmlDocument? _xml(Archive zip, String path) {
  final file = zip.findFile(path);
  if (file == null) return null;
  return XmlDocument.parse(utf8.decode(file.content, allowMalformed: true));
}

/// An .xlsx or .xlsm workbook as CSV text: one block per sheet (the first
/// five), headed `--- Sheet: name ---` when there is more than one.
String workbookCsv(Uint8List bytes) {
  final Archive zip;
  final XmlDocument? book;
  try {
    zip = ZipDecoder().decodeBytes(bytes);
    book = _xml(zip, 'xl/workbook.xml');
  } catch (_) {
    throw const SheetReadError(
      'Could not read that spreadsheet. Save it as XLSX or CSV and try again.',
    );
  }
  if (book == null) {
    throw const SheetReadError(
      'Could not read that spreadsheet. Save it as XLSX or CSV and try again.',
    );
  }
  try {
    final date1904 = book.descendantElements.any(
      (e) =>
          e.name.local == 'workbookPr' &&
          const {'1', 'true'}.contains(e.getAttribute('date1904')),
    );
    // Which file each sheet is.
    final rels = <String, String>{
      for (final r
          in _xml(zip, 'xl/_rels/workbook.xml.rels')?.descendantElements.where(
                (e) => e.name.local == 'Relationship',
              ) ??
              const <XmlElement>[])
        r.getAttribute('Id') ?? '': r.getAttribute('Target') ?? '',
    };
    final strings = [
      for (final si
          in _xml(
                zip,
                'xl/sharedStrings.xml',
              )?.rootElement.childElements.where((e) => e.name.local == 'si') ??
              const <XmlElement>[])
        _text(si),
    ];
    // Which cell styles show a date.
    final styles = _xml(zip, 'xl/styles.xml');
    final custom = <int, String>{
      for (final f
          in styles?.descendantElements.where(
                (e) => e.name.local == 'numFmt',
              ) ??
              const <XmlElement>[])
        int.tryParse(f.getAttribute('numFmtId') ?? '') ?? -1:
            f.getAttribute('formatCode') ?? '',
    };
    final dateStyle = <bool>[
      for (final xf
          in styles?.descendantElements
                  .where((e) => e.name.local == 'cellXfs')
                  .firstOrNull
                  ?.childElements ??
              const <XmlElement>[])
        () {
          final id = int.tryParse(xf.getAttribute('numFmtId') ?? '') ?? 0;
          final code = custom[id];
          return code != null ? _dateFormat(code) : _builtInDate(id);
        }(),
    ];

    final blocks = <(String, String)>[];
    final sheets = book.descendantElements
        .where((e) => e.name.local == 'sheet')
        .take(_maxSheets);
    for (final sheet in sheets) {
      final rid = sheet.attributes
          .where((a) => a.name.local == 'id' && a.name.prefix != null)
          .firstOrNull
          ?.value;
      var target = rels[rid ?? ''] ?? '';
      if (target.isEmpty) continue;
      target = target.startsWith('/')
          ? target.substring(1)
          : 'xl/${target.replaceFirst(RegExp(r'^\./'), '')}';
      final doc = _xml(zip, target);
      if (doc == null) continue;
      final csv = _sheetCsv(doc, strings, dateStyle, date1904);
      if (csv.isNotEmpty) {
        blocks.add((sheet.getAttribute('name') ?? 'Sheet', csv));
      }
    }
    if (blocks.length == 1) return blocks.single.$2;
    return blocks.map((b) => '--- Sheet: ${b.$1} ---\n${b.$2}').join('\n\n');
  } on SheetReadError {
    rethrow;
  } catch (_) {
    throw const SheetReadError(
      'Could not read that spreadsheet. Save it as XLSX or CSV and try again.',
    );
  }
}

/// One sheet as CSV, row for row as the spreadsheet numbers them (blank rows
/// kept, and the rows above the first used one).
String _sheetCsv(
  XmlDocument doc,
  List<String> strings,
  List<bool> dateStyle,
  bool date1904,
) {
  final rows = <int, Map<int, String>>{};
  var width = 1, next = 0;
  for (final row in doc.descendantElements.where(
    (e) => e.name.local == 'row',
  )) {
    final r = (int.tryParse(row.getAttribute('r') ?? '') ?? (next + 1)) - 1;
    next = r + 1;
    final cells = <int, String>{};
    var col = 0;
    for (final c in row.childElements.where((e) => e.name.local == 'c')) {
      final ref = c.getAttribute('r');
      if (ref != null) col = _columnIndex(ref);
      final type = c.getAttribute('t') ?? 'n';
      final v = c.childElements
          .where((e) => e.name.local == 'v')
          .firstOrNull
          ?.innerText;
      String value;
      switch (type) {
        case 's':
          final i = int.tryParse(v ?? '');
          value = i != null && i >= 0 && i < strings.length ? strings[i] : '';
        case 'inlineStr':
          value = _text(
            c.childElements.where((e) => e.name.local == 'is').firstOrNull,
          );
        case 'b':
          value = v == '1' ? 'Yes' : 'No';
        case 'e':
          value = '';
        case 'str':
          value = v ?? '';
        case 'd':
          value = (v ?? '')
              .replaceFirst('T', ' ')
              .replaceFirst(RegExp(r':\d\d(\.\d+)?Z?$'), '')
              .replaceFirst(RegExp(r' 00:00$'), '');
        default:
          final n = double.tryParse(v ?? '');
          final s = int.tryParse(c.getAttribute('s') ?? '') ?? 0;
          value = n == null
              ? ''
              : s < dateStyle.length && dateStyle[s]
              ? serialDateText(n, date1904: date1904)
              : numberText(n);
      }
      value = value.trim();
      if (value.isNotEmpty) cells[col] = value;
      if (col + 1 > width && value.isNotEmpty) width = col + 1;
      col++;
    }
    rows[r] = cells;
  }
  if (rows.values.every((c) => c.isEmpty)) return '';
  final last = rows.entries
      .where((e) => e.value.isNotEmpty)
      .map((e) => e.key)
      .reduce((a, b) => a > b ? a : b);
  final lines = <String>[
    for (var r = 0; r <= last; r++)
      [for (var c = 0; c < width; c++) csvCell(rows[r]?[c] ?? '')].join(','),
  ];
  return lines.join('\n');
}

String _colName(int i) {
  var n = i + 1, s = '';
  while (n > 0) {
    final r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = (n - 1) ~/ 26;
  }
  return s;
}

String _esc(String t) => t
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    // Characters XML cannot carry.
    .replaceAll(RegExp(r'[\x00-\x08\x0B\x0C\x0E-\x1F]'), '');

/// A table as a one-sheet Excel workbook: the headings in bold, numbers as
/// numbers, each column about as wide as what it holds.
Uint8List tableWorkbook({
  required String title,
  required List<String> columns,
  required List<List<Object>> rows,
}) {
  final sheetName = () {
    final t = title.replaceAll(RegExp(r'[\\/?*\[\]:]'), ' ').trim();
    final n = t.isEmpty ? 'Suwi' : t;
    return n.length > 31 ? n.substring(0, 31) : n;
  }();
  final b = StringBuffer(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>',
  );
  for (var c = 0; c < columns.length; c++) {
    var w = columns[c].length;
    for (final r in rows.take(200)) {
      if (c < r.length && '${r[c]}'.length > w) w = '${r[c]}'.length;
    }
    b.write(
      '<col min="${c + 1}" max="${c + 1}" width="${(w + 2).clamp(10, 40)}" customWidth="1"/>',
    );
  }
  b.write('</cols><sheetData>');
  void row(int n, List<Object> cells, {bool head = false}) {
    b.write('<row r="$n">');
    for (var c = 0; c < cells.length; c++) {
      final ref = '${_colName(c)}$n', v = cells[c];
      if (v is num && v.isFinite) {
        b.write('<c r="$ref"><v>$v</v></c>');
      } else {
        b.write(
          '<c r="$ref" t="inlineStr"${head ? ' s="1"' : ''}><is><t xml:space="preserve">${_esc('$v')}</t></is></c>',
        );
      }
    }
    b.write('</row>');
  }

  row(1, columns, head: true);
  for (var i = 0; i < rows.length; i++) {
    row(i + 2, rows[i]);
  }
  b.write('</sheetData></worksheet>');

  const ns = 'http://schemas.openxmlformats.org';
  final zip = Archive()
    ..add(
      ArchiveFile.string(
        '[Content_Types].xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="$ns/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
      ),
    )
    ..add(
      ArchiveFile.string(
        '_rels/.rels',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="$ns/package/2006/relationships"><Relationship Id="rId1" Type="$ns/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      ),
    )
    ..add(
      ArchiveFile.string(
        'xl/workbook.xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="$ns/spreadsheetml/2006/main" xmlns:r="$ns/officeDocument/2006/relationships"><sheets><sheet name="${_esc(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>',
      ),
    )
    ..add(
      ArchiveFile.string(
        'xl/_rels/workbook.xml.rels',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="$ns/package/2006/relationships"><Relationship Id="rId1" Type="$ns/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="$ns/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
      ),
    )
    ..add(
      ArchiveFile.string(
        'xl/styles.xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="$ns/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>',
      ),
    )
    ..add(ArchiveFile.string('xl/worksheets/sheet1.xml', b.toString()));
  return ZipEncoder().encodeBytes(zip);
}

/// A file name from a table's title: `on-leave-24-dec.xlsx`.
String tableFileName(String title) {
  final base = title
      .replaceAll(RegExp(r'[^\w\- ]+'), '')
      .trim()
      .replaceAll(RegExp(r'\s+'), '-')
      .toLowerCase();
  return '${base.isEmpty ? 'suwi-table' : base}.xlsx';
}
