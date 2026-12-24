import 'dart:convert';
import 'dart:typed_data';

import 'suwi_api.dart';
import 'suwi_sheets.dart';

/// A file attached to a question for Suwi: an image (PNG or JPEG) sent as it
/// is, or a spreadsheet (XLSX, XLSM, CSV or TSV) read here into CSV text. One
/// per message, as on the dashboard (hr-admin-web suwi/attach.ts).

const suwiAttachMaxBytes = 5 * 1024 * 1024;

/// What the server accepts of a spreadsheet's text.
const _maxTableChars = 150000;

const suwiAttachExtensions = [
  'png',
  'jpg',
  'jpeg',
  'xlsx',
  'xlsm',
  'csv',
  'tsv',
];

const suwiWrongType = 'Only images and Excel files can be attached.';

class SuwiAttachError implements Exception {
  const SuwiAttachError(this.message);
  final String message;
  @override
  String toString() => message;
}

/// What the thread shows of a file and what goes to the server.
class SuwiAttached {
  const SuwiAttached({
    required this.send,
    required this.name,
    required this.size,
    this.image,
  });

  final SuwiAttachment send;
  final String name;
  final int size;

  /// The picture itself, for its thumbnail and full-size view; null for a sheet.
  final Uint8List? image;
}

String suwiFileSize(int bytes) {
  if (bytes < 1024) return '$bytes B';
  if (bytes < 1024 * 1024) return '${(bytes / 1024).round()} KB';
  return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
}

String _ext(String name) =>
    RegExp(r'\.([a-z0-9]+)$').firstMatch(name.toLowerCase())?.group(1) ?? '';

/// Checks a picked file and makes it ready to send, or throws a
/// [SuwiAttachError] saying why not.
SuwiAttached readSuwiAttachment(String name, Uint8List bytes) {
  final ext = _ext(name);
  final image = ext == 'png' || ext == 'jpg' || ext == 'jpeg';
  if (!image && !const {'xlsx', 'xlsm', 'csv', 'tsv'}.contains(ext)) {
    // The older Excel formats are not ones a phone can read: said plainly.
    if (const {'xls', 'xlsb', 'ods'}.contains(ext)) {
      throw const SuwiAttachError(
        'Could not read that spreadsheet. Save it as XLSX or CSV and try again.',
      );
    }
    throw const SuwiAttachError(suwiWrongType);
  }
  if (bytes.length > suwiAttachMaxBytes) {
    throw SuwiAttachError(
      'That file is too large. Attach one under ${suwiFileSize(suwiAttachMaxBytes)}.',
    );
  }
  if (bytes.isEmpty) throw const SuwiAttachError('That file is empty.');
  if (image) {
    return SuwiAttached(
      send: SuwiAttachment.image(
        name: name,
        mimeType: ext == 'png' ? 'image/png' : 'image/jpeg',
        data: base64Encode(bytes),
      ),
      name: name,
      size: bytes.length,
      image: bytes,
    );
  }
  final String text;
  if (ext == 'csv' || ext == 'tsv') {
    text = utf8
        .decode(bytes, allowMalformed: true)
        .replaceFirst('﻿', '')
        .trim();
  } else {
    try {
      text = workbookCsv(bytes);
    } on SheetReadError catch (e) {
      throw SuwiAttachError(e.message);
    }
  }
  if (text.isEmpty) {
    throw const SuwiAttachError('That spreadsheet looks empty.');
  }
  if (text.length > _maxTableChars) {
    throw const SuwiAttachError(
      'That spreadsheet is too large. Attach one with fewer rows.',
    );
  }
  return SuwiAttached(
    send: SuwiAttachment.table(name: name, text: text),
    name: name,
    size: bytes.length,
  );
}
