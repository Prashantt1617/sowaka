import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';

import 'suwi_look.dart';

/// The little markdown Suwi's answers use, as the dashboard reads it
/// (hr-admin-web suwi/markdown.tsx): paragraphs, **bold**, bullet and
/// numbered lists, pipe tables, headings, `code` and links. A link to
/// emp:USER_ID opens that person's profile; an http link opens outside the
/// app. Rule lines (---) are dropped and $$ markers stripped.

sealed class MdBlock {
  const MdBlock();
}

class MdParagraph extends MdBlock {
  const MdParagraph(this.text);
  final String text;
}

class MdHeading extends MdBlock {
  const MdHeading(this.text);
  final String text;
}

class MdList extends MdBlock {
  const MdList(this.items, {required this.ordered});
  final List<String> items;
  final bool ordered;
}

class MdTable extends MdBlock {
  const MdTable(this.head, this.rows);
  final List<String> head;
  final List<List<String>> rows;
}

enum MdSpanKind { text, bold, code, link }

class MdSpan {
  const MdSpan(this.kind, this.text, [this.href]);
  final MdSpanKind kind;
  final String text;
  final String? href;
}

final _rule = RegExp(r'^\s*([-*_])(\s*\1){2,}\s*$');
final _row = RegExp(r'^\s*\|.*\|\s*$');
final _sep = RegExp(r'^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$');
final _item = RegExp(r'^\s*([-*•]|\d+[.)])\s+');
final _numbered = RegExp(r'^\s*\d+[.)]\s+');
final _heading = RegExp(r'^#{1,3}\s');
final _inline = RegExp(
  r'\*\*(.+?)\*\*|\[([^\]]+)\]\((emp:[^)\s]+|https?:[^)\s]+)\)|`([^`]+)`',
);

List<String> _cells(String l) => l
    .trim()
    .replaceAll(RegExp(r'^\||\|$'), '')
    .split('|')
    .map((c) => c.trim())
    .toList();

List<MdBlock> parseSuwiMarkdown(String text) {
  final lines = text
      .replaceAll('\r', '')
      .replaceAll(r'$$', '')
      .split('\n')
      .where((l) => !_rule.hasMatch(l))
      .toList();
  final out = <MdBlock>[];
  var i = 0;
  while (i < lines.length) {
    final l = lines[i];
    if (l.trim().isEmpty) {
      i++;
      continue;
    }
    if (_row.hasMatch(l) &&
        i + 1 < lines.length &&
        _sep.hasMatch(lines[i + 1])) {
      final head = _cells(l);
      i += 2;
      final rows = <List<String>>[];
      while (i < lines.length && _row.hasMatch(lines[i])) {
        rows.add(_cells(lines[i++]));
      }
      out.add(MdTable(head, rows));
      continue;
    }
    if (_item.hasMatch(l)) {
      final ordered = _numbered.hasMatch(l);
      final items = <String>[];
      while (i < lines.length && _item.hasMatch(lines[i])) {
        items.add(lines[i++].replaceFirst(_item, ''));
      }
      out.add(MdList(items, ordered: ordered));
      continue;
    }
    if (_heading.hasMatch(l)) {
      out.add(MdHeading(l.replaceFirst(_heading, '')));
      i++;
      continue;
    }
    final para = <String>[];
    while (i < lines.length &&
        lines[i].trim().isNotEmpty &&
        !_row.hasMatch(lines[i]) &&
        !_item.hasMatch(lines[i]) &&
        !_heading.hasMatch(lines[i])) {
      para.add(lines[i++]);
    }
    out.add(MdParagraph(para.join(' ')));
  }
  return out;
}

List<MdSpan> parseSuwiInline(String s) {
  final parts = <MdSpan>[];
  var last = 0;
  for (final m in _inline.allMatches(s)) {
    if (m.start > last) {
      parts.add(MdSpan(MdSpanKind.text, s.substring(last, m.start)));
    }
    if (m.group(1) != null) {
      parts.add(MdSpan(MdSpanKind.bold, m.group(1)!));
    } else if (m.group(2) != null) {
      parts.add(MdSpan(MdSpanKind.link, m.group(2)!, m.group(3)));
    } else {
      parts.add(MdSpan(MdSpanKind.code, m.group(4)!));
    }
    last = m.end;
  }
  if (last < s.length) parts.add(MdSpan(MdSpanKind.text, s.substring(last)));
  return parts;
}

class SuwiMarkdown extends StatefulWidget {
  const SuwiMarkdown({
    super.key,
    required this.text,
    required this.onPerson,
    required this.onWeb,
    this.color = SuwiLook.ink,
  });

  final String text;
  final void Function(String userId) onPerson;
  final void Function(String url) onWeb;
  final Color color;

  @override
  State<SuwiMarkdown> createState() => _SuwiMarkdownState();
}

class _SuwiMarkdownState extends State<SuwiMarkdown> {
  final _taps = <TapGestureRecognizer>[];

  void _forget() {
    for (final t in _taps) {
      t.dispose();
    }
    _taps.clear();
  }

  @override
  void dispose() {
    _forget();
    super.dispose();
  }

  TextStyle get _base => SuwiLook.text(13.5, color: widget.color, height: 1.55);

  InlineSpan _spans(String s, {TextStyle? style}) {
    final base = style ?? _base;
    return TextSpan(
      style: base,
      children: [
        for (final p in parseSuwiInline(s))
          switch (p.kind) {
            MdSpanKind.text => TextSpan(text: p.text),
            MdSpanKind.bold => TextSpan(
              text: p.text,
              style: SuwiLook.text(
                base.fontSize!,
                weight: FontWeight.w600,
                color: base.color!,
                height: base.height,
              ),
            ),
            MdSpanKind.code => TextSpan(
              text: p.text,
              style: base.copyWith(
                fontSize: base.fontSize! * .92,
                backgroundColor: SuwiLook.surface2,
              ),
            ),
            MdSpanKind.link => TextSpan(
              text: p.text,
              style: SuwiLook.text(
                base.fontSize!,
                weight: FontWeight.w500,
                color: SuwiLook.link,
                height: base.height,
              ),
              recognizer: () {
                final href = p.href ?? '';
                final tap = TapGestureRecognizer()
                  ..onTap = () => href.startsWith('emp:')
                      ? widget.onPerson(href.substring(4))
                      : widget.onWeb(href);
                _taps.add(tap);
                return tap;
              }(),
            ),
          },
      ],
    );
  }

  Widget _table(MdTable t) {
    final headStyle = SuwiLook.text(
      11.5,
      weight: FontWeight.w500,
      color: SuwiLook.ink3,
    );
    final cellStyle = SuwiLook.text(12.5, color: widget.color, height: 1.45);
    const under = BoxDecoration(
      border: Border(bottom: BorderSide(color: SuwiLook.line)),
    );
    Widget cell(String s, TextStyle style) => Padding(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
      child: Text.rich(_spans(s, style: style)),
    );
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: LayoutBuilder(
        builder: (context, box) => SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: ConstrainedBox(
            constraints: BoxConstraints(minWidth: box.maxWidth),
            child: Table(
              defaultColumnWidth: const IntrinsicColumnWidth(),
              children: [
                TableRow(
                  decoration: under,
                  children: [for (final h in t.head) cell(h, headStyle)],
                ),
                for (final r in t.rows)
                  TableRow(
                    decoration: under,
                    children: [
                      for (var j = 0; j < t.head.length; j++)
                        cell(j < r.length ? r[j] : '', cellStyle),
                    ],
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    _forget();
    final blocks = parseSuwiMarkdown(widget.text);
    final children = <Widget>[];
    for (final b in blocks) {
      switch (b) {
        case MdParagraph():
          children.add(
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Text.rich(_spans(b.text)),
            ),
          );
        case MdHeading():
          children.add(
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text.rich(
                _spans(
                  b.text,
                  style: SuwiLook.text(
                    13.5,
                    weight: FontWeight.w600,
                    color: widget.color,
                    height: 1.55,
                  ),
                ),
              ),
            ),
          );
        case MdList():
          children.add(
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (var j = 0; j < b.items.length; j++)
                    Padding(
                      padding: EdgeInsets.only(top: j == 0 ? 0 : 3),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          SizedBox(
                            width: 20,
                            child: Text(
                              b.ordered ? '${j + 1}.' : '•',
                              style: _base,
                            ),
                          ),
                          Expanded(child: Text.rich(_spans(b.items[j]))),
                        ],
                      ),
                    ),
                ],
              ),
            ),
          );
        case MdTable():
          children.add(_table(b));
      }
    }
    // The first and last block sit flush with the bubble's padding.
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: children,
    );
  }
}
