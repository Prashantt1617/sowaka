import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../shared/app_toast.dart';
import 'suwi_api.dart';
import 'suwi_attach.dart';
import 'suwi_chat_screen.dart';
import 'suwi_globe.dart';
import 'suwi_look.dart';
import 'suwi_sheets.dart';

/// The pieces of Suwi's chat: its small buttons and chips, the answer bubble,
/// a table from the data, a file to download, "What I checked", and the
/// "What will happen" card (hr-admin-web suwi/SuwiPanel.tsx, suwi.css).

/// A small pill button; [primary] is the copper one that confirms.
class SuwiButton extends StatelessWidget {
  const SuwiButton({
    super.key,
    required String this.label,
    required this.onTap,
    this.primary = false,
  }) : icon = null,
       semanticLabel = null;

  const SuwiButton.icon({
    super.key,
    required IconData this.icon,
    required String this.semanticLabel,
    required this.onTap,
  }) : label = null,
       primary = false;

  final String? label;
  final IconData? icon;
  final String? semanticLabel;
  final VoidCallback? onTap;
  final bool primary;

  @override
  Widget build(BuildContext context) {
    final off = onTap == null;
    final label = this.label;
    return Semantics(
      button: true,
      label: semanticLabel ?? label,
      excludeSemantics: true,
      child: Opacity(
        opacity: off ? .55 : 1,
        child: Material(
          color: primary ? SuwiLook.suwi : SuwiLook.surface,
          shape: StadiumBorder(
            side: BorderSide(color: primary ? SuwiLook.suwi : SuwiLook.line2),
          ),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: onTap,
            child: Container(
              height: primary ? 34 : 32,
              width: label == null ? 32 : null,
              padding: label == null
                  ? null
                  : EdgeInsets.symmetric(horizontal: primary ? 16 : 12),
              alignment: Alignment.center,
              child: label == null
                  ? Icon(icon, size: 17, color: SuwiLook.ink2)
                  : Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: SuwiLook.text(
                        primary ? 13 : 12.5,
                        weight: primary ? FontWeight.w600 : FontWeight.w500,
                        color: primary ? Colors.white : SuwiLook.ink,
                      ),
                    ),
            ),
          ),
        ),
      ),
    );
  }
}

/// A question to tap: a starter, a follow-up, or one of Suwi's choices.
class SuwiChip extends StatelessWidget {
  const SuwiChip({super.key, required this.label, required this.onTap});

  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: SuwiLook.suwiSoft,
      shape: const StadiumBorder(side: BorderSide(color: SuwiLook.suwiLine)),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 5),
          child: Text(
            label,
            style: SuwiLook.text(12, color: SuwiLook.suwiInk, height: 1.5),
          ),
        ),
      ),
    );
  }
}

/// A tiny copper pill inside a card or under a table: Why?, Show all, Download Excel.
class SuwiMini extends StatelessWidget {
  const SuwiMini({super.key, required this.label, required this.onTap});

  final String label;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: SuwiLook.suwiSoft,
      shape: const StadiumBorder(side: BorderSide(color: SuwiLook.suwiLine)),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
          child: Text(
            label,
            style: SuwiLook.text(11.5, color: SuwiLook.suwiInk, height: 1.5),
          ),
        ),
      ),
    );
  }
}

/// What Suwi says: a white bubble with its top-left corner tucked in.
class SuwiBubble extends StatelessWidget {
  const SuwiBubble({super.key, required this.child, this.error = false});

  final Widget child;
  final bool error;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      decoration: BoxDecoration(
        color: SuwiLook.surface,
        border: Border.all(color: error ? SuwiLook.badLine : SuwiLook.line),
        borderRadius: const BorderRadius.only(
          topLeft: Radius.circular(4),
          topRight: Radius.circular(16),
          bottomLeft: Radius.circular(16),
          bottomRight: Radius.circular(16),
        ),
      ),
      child: child,
    );
  }
}

/// A file in the thread or waiting to be sent: a thumbnail or the sheet icon,
/// its name and size.
class SuwiFileCard extends StatelessWidget {
  const SuwiFileCard({
    super.key,
    required this.name,
    required this.size,
    this.image,
    this.onRemove,
  });

  final String name;
  final int size;
  final Uint8List? image;
  final VoidCallback? onRemove;

  @override
  Widget build(BuildContext context) {
    final image = this.image;
    return Container(
      padding: const EdgeInsets.fromLTRB(8, 6, 6, 6),
      decoration: BoxDecoration(
        color: SuwiLook.surface,
        border: Border.all(color: SuwiLook.line2),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Row(
        mainAxisSize: onRemove == null ? MainAxisSize.min : MainAxisSize.max,
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(8),
            child: image != null
                ? Image.memory(image, width: 34, height: 34, fit: BoxFit.cover)
                : Container(
                    width: 34,
                    height: 34,
                    color: SuwiLook.okBg,
                    child: const Icon(
                      Icons.table_chart_outlined,
                      size: 18,
                      color: SuwiLook.ok,
                    ),
                  ),
          ),
          const SizedBox(width: 10),
          Flexible(
            fit: onRemove == null ? FlexFit.loose : FlexFit.tight,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: SuwiLook.text(
                    13,
                    weight: FontWeight.w500,
                    height: 1.3,
                  ),
                ),
                Text(
                  suwiFileSize(size),
                  style: SuwiLook.text(11.5, color: SuwiLook.ink3, height: 1.3),
                ),
              ],
            ),
          ),
          if (onRemove != null)
            Semantics(
              button: true,
              label: 'Remove $name',
              child: InkResponse(
                onTap: onRemove,
                radius: 16,
                child: const SizedBox.square(
                  dimension: 26,
                  child: Icon(
                    Icons.close_rounded,
                    size: 15,
                    color: SuwiLook.ink3,
                  ),
                ),
              ),
            )
          else
            const SizedBox(width: 6),
        ],
      ),
    );
  }
}

/// A bordered table that scrolls sideways when it is wider than the bubble.
/// [lastStrong]: the last column in Suwi's copper, as the dashboard's has it.
class SuwiDataTable extends StatelessWidget {
  const SuwiDataTable({
    super.key,
    required this.columns,
    required this.rows,
    this.dim = const {},
  });

  final List<String> columns;
  final List<List<String>> rows;

  /// Rows drawn in grey: nothing changes for them.
  final Set<int> dim;

  @override
  Widget build(BuildContext context) {
    Widget cell(String s, TextStyle style) => Padding(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
      child: Text(s, style: style),
    );
    final head = SuwiLook.text(
      12.5,
      weight: FontWeight.w500,
      color: SuwiLook.ink3,
    );
    return Container(
      decoration: BoxDecoration(
        border: Border.all(color: SuwiLook.line),
        borderRadius: BorderRadius.circular(10),
      ),
      clipBehavior: Clip.antiAlias,
      child: LayoutBuilder(
        builder: (context, box) => SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: ConstrainedBox(
            constraints: BoxConstraints(minWidth: box.maxWidth),
            child: Table(
              defaultColumnWidth: const IntrinsicColumnWidth(),
              children: [
                TableRow(
                  decoration: const BoxDecoration(color: SuwiLook.surface2),
                  children: [for (final c in columns) cell(c, head)],
                ),
                for (var i = 0; i < rows.length; i++)
                  TableRow(
                    decoration: const BoxDecoration(
                      border: Border(top: BorderSide(color: SuwiLook.line)),
                    ),
                    children: [
                      for (var j = 0; j < columns.length; j++)
                        cell(
                          j < rows[i].length ? rows[i][j] : '',
                          dim.contains(i)
                              ? SuwiLook.text(12.5, color: SuwiLook.ink3)
                              : j == columns.length - 1
                              ? SuwiLook.text(
                                  12.5,
                                  weight: FontWeight.w500,
                                  color: SuwiLook.suwiInk,
                                )
                              : SuwiLook.text(12.5),
                        ),
                    ],
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// A list from the data, under the answer: the first 8 rows, then all on
/// request, the same list on its page where the app has one, and the whole
/// list as an Excel file.
class SuwiAnswerTable extends StatefulWidget {
  const SuwiAnswerTable({
    super.key,
    required this.table,
    required this.actions,
  });

  final SuwiTable table;
  final SuwiChatActions actions;

  @override
  State<SuwiAnswerTable> createState() => _SuwiAnswerTableState();
}

class _SuwiAnswerTableState extends State<SuwiAnswerTable> {
  bool _all = false;
  bool _saving = false;

  Future<void> _download() async {
    final t = widget.table;
    setState(() => _saving = true);
    try {
      final bytes = tableWorkbook(
        title: t.title,
        columns: t.columns,
        rows: t.rows,
      );
      await widget.actions.saveFile(context, tableFileName(t.title), bytes);
    } catch (_) {
      if (mounted) {
        showAppToast(context, 'Could not make that file. Try again.');
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = widget.table;
    final shown = _all ? t.rows : t.rows.take(8).toList();
    final report = t.report;
    final more = t.rows.length - 8;
    return Padding(
      padding: const EdgeInsets.only(top: 8, bottom: 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(t.title, style: SuwiLook.text(12.5, color: SuwiLook.ink2)),
          const SizedBox(height: 6),
          SuwiDataTable(
            columns: t.columns,
            rows: [
              for (final r in shown) [for (final c in r) '$c'],
            ],
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 6,
            children: [
              if (report != null && widget.actions.canOpen(report))
                SuwiMini(
                  label:
                      '${more > 0 && !_all ? '$more more · ' : ''}See all in ${report.label.replaceFirst(RegExp(r'^(See (all )?in|Open)\s+', caseSensitive: false), '')} →',
                  onTap: () => widget.actions.open(context, report),
                ),
              if (more > 0)
                SuwiMini(
                  label: _all ? 'Show fewer' : 'Show all ${t.rows.length}',
                  onTap: () => setState(() => _all = !_all),
                ),
              SuwiMini(
                label: _saving ? 'Making the file…' : 'Download Excel',
                onTap: _saving ? null : _download,
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// A file Suwi made: downloaded right here in the chat, with its progress,
/// then handed to the phone to save or send.
class SuwiFileDownload extends StatefulWidget {
  const SuwiFileDownload({
    super.key,
    required this.label,
    required this.file,
    required this.api,
    required this.save,
  });

  final String label;
  final SuwiFile file;
  final SuwiApi api;
  final Future<void> Function(
    BuildContext context,
    String name,
    List<int> bytes,
  )
  save;

  @override
  State<SuwiFileDownload> createState() => _SuwiFileDownloadState();
}

enum _Download { idle, busy, done, error }

class _SuwiFileDownloadState extends State<SuwiFileDownload> {
  _Download _state = _Download.idle;
  double _share = 0;
  String _error = '';
  Uint8List? _bytes;

  static String _mb(num n) => '${(n / 1048576).toStringAsFixed(1)} MB';

  Future<void> _start() async {
    if (_state == _Download.busy) return;
    final kept = _bytes;
    if (kept != null) {
      await widget.save(context, widget.file.name, kept);
      return;
    }
    setState(() {
      _state = _Download.busy;
      _share = 0;
      _error = '';
    });
    try {
      final bytes = await widget.api.download(widget.file, (s) {
        if (mounted) setState(() => _share = s);
      });
      _bytes = bytes;
      if (!mounted) return;
      setState(() => _state = _Download.done);
      await widget.save(context, widget.file.name, bytes);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e is SuwiApiError
            ? e.message
            : 'Could not download that file. Try again.';
        _state = _Download.error;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final pct = (_share * 100).round();
    final file = widget.file;
    return SizedBox(
      width: double.infinity,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          SuwiButton(
            label: switch (_state) {
              _Download.busy => 'Downloading $pct%…',
              _Download.done => 'Downloaded ✓ · Save again',
              _Download.error => 'Try the download again',
              _Download.idle => '${widget.label} · ${_mb(file.size)}',
            },
            onTap: _state == _Download.busy ? null : _start,
          ),
          if (_state == _Download.busy) ...[
            const SizedBox(height: 4),
            ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 260),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(999),
                child: LinearProgressIndicator(
                  value: _share,
                  minHeight: 6,
                  backgroundColor: SuwiLook.line,
                  color: SuwiLook.suwiInk,
                ),
              ),
            ),
            const SizedBox(height: 4),
            Text(
              '${_mb(_share * file.size)} of ${_mb(file.size)}',
              style: SuwiLook.text(11.5, color: SuwiLook.ink3),
            ),
          ],
          if (_state == _Download.done)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(
                file.name,
                style: SuwiLook.text(11.5, color: SuwiLook.ink3),
              ),
            ),
          if (_state == _Download.error)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(
                _error,
                style: SuwiLook.text(11.5, color: SuwiLook.bad),
              ),
            ),
        ],
      ),
    );
  }
}

/// "What I checked": closed until tapped.
class SuwiChecked extends StatefulWidget {
  const SuwiChecked({super.key, required this.checked});

  final List<String> checked;

  @override
  State<SuwiChecked> createState() => _SuwiCheckedState();
}

class _SuwiCheckedState extends State<SuwiChecked> {
  bool _open = false;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(top: 10, bottom: 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Semantics(
            button: true,
            expanded: _open,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => setState(() => _open = !_open),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  AnimatedRotation(
                    turns: _open ? .25 : 0,
                    duration: const Duration(milliseconds: 150),
                    child: const Icon(
                      Icons.play_arrow_rounded,
                      size: 14,
                      color: SuwiLook.suwiInk,
                    ),
                  ),
                  const SizedBox(width: 3),
                  Text(
                    'What I checked',
                    style: SuwiLook.text(
                      12,
                      weight: FontWeight.w500,
                      color: SuwiLook.suwiInk,
                    ),
                  ),
                ],
              ),
            ),
          ),
          if (_open)
            Padding(
              padding: const EdgeInsets.only(top: 6, left: 6),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (final c in widget.checked)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 2),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '•  ',
                            style: SuwiLook.text(
                              12,
                              color: SuwiLook.ink3,
                              height: 1.5,
                            ),
                          ),
                          Expanded(
                            child: Text(
                              c,
                              style: SuwiLook.text(
                                12,
                                color: SuwiLook.ink3,
                                height: 1.5,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

/// A prepared change: what will happen, Why?, and the only button that saves it.
class SuwiProposalCard extends StatefulWidget {
  const SuwiProposalCard({
    super.key,
    required this.proposal,
    required this.api,
    required this.onChange,
  });

  final SuwiProposal proposal;
  final SuwiApi api;
  final void Function(SuwiProposal next) onChange;

  @override
  State<SuwiProposalCard> createState() => _SuwiProposalCardState();
}

class _SuwiProposalCardState extends State<SuwiProposalCard> {
  final _typed = TextEditingController();
  bool _busy = false;
  int? _why;
  bool _allRows = false;

  @override
  void initState() {
    super.initState();
    _typed.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _typed.dispose();
    super.dispose();
  }

  Future<void> _run(Future<SuwiProposal> Function() what) async {
    setState(() => _busy = true);
    try {
      widget.onChange(await what());
    } catch (e) {
      if (mounted) {
        showAppToast(
          context,
          e is SuwiApiError ? e.message : 'Could not do that',
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = widget.proposal;
    final pending = p.status == 'pending';
    final tone = switch (p.status) {
      'done' => SuwiLook.ok,
      'failed' => SuwiLook.bad,
      _ => SuwiLook.suwiInk,
    };
    final word = p.typeToConfirm;
    final typedRight =
        word == null || _typed.text.trim().toLowerCase() == word.toLowerCase();
    final preview = p.preview;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          begin: Alignment(-1, -.6),
          end: Alignment(1, .6),
          colors: [SuwiLook.suwiSoft, SuwiLook.surface],
          stops: [0, .55],
        ),
        border: Border.all(color: SuwiLook.suwiLine),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  switch (p.status) {
                    'pending' => 'WHAT WILL HAPPEN',
                    'done' => 'DONE',
                    'undone' => 'UNDONE',
                    'failed' => 'FAILED',
                    final other => other.toUpperCase(),
                  },
                  style: SuwiLook.text(
                    11,
                    weight: FontWeight.w600,
                    color: tone,
                    letterSpacing: .66,
                  ),
                ),
              ),
              if (pending && p.effectiveFrom != null)
                Text(
                  'from ${p.effectiveFrom}',
                  style: SuwiLook.text(11.5, color: SuwiLook.ink3),
                ),
            ],
          ),
          const SizedBox(height: 8),
          Text(p.title, style: SuwiLook.text(14.5, weight: FontWeight.w600)),
          const SizedBox(height: 8),
          Text(
            p.summary,
            style: SuwiLook.text(13, color: SuwiLook.ink2, height: 1.5),
          ),
          if (preview != null) ...[
            const SizedBox(height: 8),
            _preview(preview),
          ],
          if (pending && p.lines.isNotEmpty) ...[
            const SizedBox(height: 8),
            for (var i = 0; i < p.lines.length; i++)
              Padding(
                padding: EdgeInsets.only(top: i == 0 ? 0 : 4),
                child: _line(i, p.lines[i]),
              ),
          ],
          if (!pending && p.message != null) ...[
            const SizedBox(height: 8),
            Text(
              p.message!,
              style: SuwiLook.text(13, color: tone, height: 1.5),
            ),
          ],
          if (pending) ...[
            const SizedBox(height: 10),
            if (word != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: SizedBox(
                  height: 34,
                  child: TextField(
                    controller: _typed,
                    style: SuwiLook.text(13),
                    cursorColor: SuwiLook.suwi,
                    decoration: InputDecoration(
                      isDense: true,
                      filled: true,
                      fillColor: SuwiLook.surface,
                      hintText: 'Type $word to confirm',
                      hintStyle: SuwiLook.text(13, color: SuwiLook.ink3),
                      contentPadding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 8,
                      ),
                      border: _pill(SuwiLook.line2),
                      enabledBorder: _pill(SuwiLook.line2),
                      focusedBorder: _pill(SuwiLook.suwi),
                    ),
                  ),
                ),
              ),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                SuwiButton(
                  key: ValueKey('suwi-confirm-${p.id}'),
                  label: _busy ? 'Working…' : 'Confirm',
                  primary: true,
                  onTap: _busy || !typedRight
                      ? null
                      : () => _run(() => widget.api.confirm(p.id, _typed.text)),
                ),
                SuwiButton(
                  label: 'Cancel',
                  onTap: _busy
                      ? null
                      : () => _run(() async {
                          await widget.api.cancel(p.id);
                          return p.withStatus('cancelled');
                        }),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Padding(
                  padding: EdgeInsets.only(top: 1),
                  child: SuwiBall(size: 16),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'Prepared by Suwi · you confirm. Recorded in Suwi\'s activity as "via Suwi".',
                    style: SuwiLook.text(
                      11.5,
                      color: SuwiLook.ink3,
                      height: 1.45,
                    ),
                  ),
                ),
              ],
            ),
          ],
          if (p.status == 'done' && p.undoable) ...[
            const SizedBox(height: 8),
            SuwiButton(
              label: _busy ? 'Working…' : 'Undo',
              onTap: _busy ? null : () => _run(() => widget.api.undo(p.id)),
            ),
          ],
        ],
      ),
    );
  }

  static OutlineInputBorder _pill(Color color) => OutlineInputBorder(
    borderRadius: BorderRadius.circular(999),
    borderSide: BorderSide(color: color),
  );

  Widget _line(int i, SuwiProposalLine l) {
    final color = l.warn ? SuwiLook.warn : SuwiLook.ink;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: 18,
              child: Text(
                '•',
                style: SuwiLook.text(13, color: color, height: 1.5),
              ),
            ),
            Expanded(
              child: Text.rich(
                TextSpan(
                  style: SuwiLook.text(13, color: color, height: 1.5),
                  children: [
                    TextSpan(text: l.text),
                    if (l.why != null)
                      WidgetSpan(
                        alignment: PlaceholderAlignment.middle,
                        child: Padding(
                          padding: const EdgeInsets.only(left: 6),
                          child: SuwiMini(
                            label: 'Why?',
                            onTap: () =>
                                setState(() => _why = _why == i ? null : i),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ],
        ),
        if (_why == i && l.why != null)
          Container(
            margin: const EdgeInsets.only(top: 4, left: 18),
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
            decoration: BoxDecoration(
              color: SuwiLook.surface2,
              borderRadius: BorderRadius.circular(10),
            ),
            child: Text(
              l.why!,
              style: SuwiLook.text(12.5, color: SuwiLook.ink2, height: 1.5),
            ),
          ),
      ],
    );
  }

  /// A bulk card's people: current and new value each, then who was left out and why.
  Widget _preview(SuwiPreview preview) {
    final changing = preview.rows.where((r) => r.current != r.next).length;
    final same = preview.rows.length - changing;
    final shown = _allRows ? preview.rows : preview.rows.take(8).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          '$changing will change${same > 0 ? ' · $same already have it' : ''}${preview.skipped.isNotEmpty ? " · ${preview.skipped.length} couldn't be matched" : ''}',
          style: SuwiLook.text(12.5, color: SuwiLook.ink2),
        ),
        const SizedBox(height: 6),
        SuwiDataTable(
          columns: ['Employee', '${preview.field}: now', 'New'],
          rows: [
            for (final r in shown) [r.name, r.current, r.next],
          ],
          dim: {
            for (var i = 0; i < shown.length; i++)
              if (shown[i].current == shown[i].next) i,
          },
        ),
        if (preview.rows.length > 8)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Align(
              alignment: Alignment.centerLeft,
              child: SuwiMini(
                label: _allRows
                    ? 'Show fewer'
                    : 'Show all ${preview.rows.length}',
                onTap: () => setState(() => _allRows = !_allRows),
              ),
            ),
          ),
        if (preview.skipped.isNotEmpty) ...[
          const SizedBox(height: 8),
          Text(
            "Couldn't match",
            style: SuwiLook.text(
              12.5,
              weight: FontWeight.w600,
              color: SuwiLook.warn,
            ),
          ),
          for (final (who, reason) in preview.skipped)
            Padding(
              padding: const EdgeInsets.only(top: 4, left: 6),
              child: Text.rich(
                TextSpan(
                  style: SuwiLook.text(
                    12.5,
                    color: SuwiLook.ink2,
                    height: 1.45,
                  ),
                  children: [
                    const TextSpan(text: '•  '),
                    TextSpan(
                      text: who,
                      style: const TextStyle(color: SuwiLook.ink),
                    ),
                    TextSpan(text: ' — $reason'),
                  ],
                ),
              ),
            ),
        ],
      ],
    );
  }
}
