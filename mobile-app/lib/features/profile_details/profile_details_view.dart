import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';

import '../lifecycle/onboarding/joiner/joiner_details.dart';
import '../lifecycle/onboarding/joiner/joiner_parts.dart' show JPage;
import '../lifecycle/onboarding/presentation/onboarding_kit.dart'
    show OnbColors, OnbPrimaryButton, OnbText;
import 'package:path_provider/path_provider.dart';
import 'package:printing/printing.dart';
import 'package:url_launcher/url_launcher.dart';

import '../shared/app_toast.dart';
import '../shared/attachment_picker.dart';
import '../shared/photo_viewer.dart';
import 'profile_details_api.dart';

const _red = Color(0xFFD92D20);
const _redTint = Color(0xFFFDECEA);
const _amber = Color(0xFFB45309);
const _ink = Color(0xFF222222);
const _ink3 = Color(0xFF717171);
const _line = Color(0xFFEBEBEB);

/// "Documents and details" under My Profile › Work detail: what is pending
/// first (to upload, to fill, or asked again by HR), then what was sent, then
/// the documents to give if they have them.
class ProfileDetailsSection extends StatefulWidget {
  const ProfileDetailsSection({
    super.key,
    required this.api,
    required this.details,
    required this.onChanged,
    this.initiallyExpanded = false,
  });

  final ProfileDetailsApi api;
  final ProfileDetails details;
  final ValueChanged<ProfileDetails> onChanged;

  /// Closed by default: the header and its pending count show, the items
  /// open under it on a tap of the chevron.
  final bool initiallyExpanded;

  @override
  State<ProfileDetailsSection> createState() => _ProfileDetailsSectionState();
}

class _ProfileDetailsSectionState extends State<ProfileDetailsSection> {
  String? _uploading;
  late bool _expanded = widget.initiallyExpanded;

  Future<void> _upload(DetailsDocument doc) async {
    final picked = await pickAttachment(context);
    if (picked == null || !mounted) return;
    setState(() => _uploading = doc.key);
    try {
      final next = await widget.api.upload(
        doc.key,
        fileName: picked.name,
        bytes: picked.bytes,
      );
      widget.onChanged(next);
      if (mounted) showAppToast(context, '${doc.label} sent to HR');
    } catch (e) {
      if (mounted) showAppToast(context, '$e');
    } finally {
      if (mounted) setState(() => _uploading = null);
    }
  }

  Future<void> _open(DetailsSection s) async {
    final next = await Navigator.of(context).push<ProfileDetails>(
      MaterialPageRoute(
        builder: (_) => ProfileDetailsSectionScreen(
          api: widget.api,
          details: widget.details,
          sectionKey: s.key,
        ),
      ),
    );
    if (next != null) widget.onChanged(next);
  }

  @override
  Widget build(BuildContext context) {
    final d = widget.details;
    final pendingSections = d.sections.where((s) => s.pending).toList();
    final pendingDocs = d.documents.where((x) => x.pending).toList();
    // Approved ones leave this list: their answers read as Work detail rows
    // and their files sit in the Documentation tab.
    final sentSections = d.sections
        .where((s) => s.status == DetailsStatus.inReview)
        .toList();
    final sentDocs = d.documents
        .where((x) => x.status == DetailsStatus.inReview)
        .toList();
    final optional = d.documents
        .where((x) => !x.required && x.status == DetailsStatus.todo)
        .toList();
    // One list, the ones HR asked for again first. No status words: what is
    // asked for again shows HR's note when it is opened.
    final todo = [
      for (final x in pendingDocs.where(
        (x) => x.status == DetailsStatus.sentBack,
      ))
        _docLine(x),
      for (final sec in pendingSections.where(
        (s) => s.status == DetailsStatus.sentBack,
      ))
        _sectionLine(sec),
      for (final x in pendingDocs.where((x) => x.status == DetailsStatus.todo))
        _docLine(x),
      for (final sec in pendingSections.where(
        (s) => s.status == DetailsStatus.todo,
      ))
        _sectionLine(sec),
    ];
    return Column(
      key: const ValueKey('profile-details'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 12),
        Container(height: 1, color: _line),
        const SizedBox(height: 20),
        InkWell(
          key: const ValueKey('details-toggle'),
          onTap: () => setState(() => _expanded = !_expanded),
          borderRadius: BorderRadius.circular(8),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Row(
              children: [
                const Expanded(
                  child: Text(
                    'Documents and details',
                    style: TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                      color: _ink,
                    ),
                  ),
                ),
                if (d.pending > 0)
                  Container(
                    key: const ValueKey('details-pending'),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 4,
                    ),
                    decoration: BoxDecoration(
                      color: _red,
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text(
                      '${d.pending} pending',
                      style: const TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        color: Colors.white,
                      ),
                    ),
                  ),
                const SizedBox(width: 6),
                AnimatedRotation(
                  turns: _expanded ? 0.5 : 0,
                  duration: const Duration(milliseconds: 180),
                  child: const Icon(
                    Icons.keyboard_arrow_down_rounded,
                    size: 24,
                    color: _ink,
                  ),
                ),
              ],
            ),
          ),
        ),
        if (_expanded) ...[
          const SizedBox(height: 8),
          if (d.pending > 0)
            const Text(
              'Your HR team has asked for these documents and details. '
              'Please submit them.',
              key: ValueKey('details-ask'),
              style: TextStyle(fontSize: 13.5, height: 1.4, color: _ink),
            ),
          const SizedBox(height: 12),
          if (todo.isNotEmpty) ...[
            _Card(children: todo),
            const SizedBox(height: 12),
          ],
          if (sentSections.isNotEmpty || sentDocs.isNotEmpty) ...[
            const _Eyebrow('WITH HR'),
            _Card(
              children: [
                for (final x in sentDocs)
                  _Line(
                    key: ValueKey('details-doc-${x.key}'),
                    title: x.label,
                    sub: x.files.map((f) => f.name).join(', '),
                    pill: x.status,
                  ),
                for (final s in sentSections)
                  _Line(
                    key: ValueKey('details-section-${s.key}'),
                    title: s.title,
                    sub: s.summary,
                    pill: s.status,
                    onTap: () => unawaited(_open(s)),
                  ),
              ],
            ),
            const SizedBox(height: 12),
          ],
          if (optional.isNotEmpty) ...[
            const _Eyebrow('IF YOU HAVE THEM'),
            _Card(
              children: [
                for (final x in optional)
                  _Line(
                    key: ValueKey('details-doc-${x.key}'),
                    title: x.label,
                    action: _uploading == x.key ? 'Sending…' : 'Upload',
                    onAction: _uploading == null
                        ? () => unawaited(_upload(x))
                        : null,
                  ),
              ],
            ),
          ],
        ],
      ],
    );
  }

  Widget _docLine(DetailsDocument x) {
    // Asked again, or the payslip with its first-job choice: a sheet first.
    final sheet =
        x.status == DetailsStatus.sentBack ||
        (x.firstJobChoice && x.status == DetailsStatus.todo);
    final go = _uploading == null
        ? () => unawaited(sheet ? _openDocSheet(x) : _upload(x))
        : null;
    return _Line(
      key: ValueKey('details-doc-${x.key}'),
      title: x.label,
      action: _uploading == x.key ? 'Sending…' : 'Upload',
      onAction: go,
      onTap: sheet ? go : null,
    );
  }

  Widget _sectionLine(DetailsSection s) => _Line(
    key: ValueKey('details-section-${s.key}'),
    title: s.title,
    action: 'Fill in',
    onAction: () => unawaited(_open(s)),
  );

  /// A document's sheet: HR's note when they asked for it again; for the
  /// last company's payslip, "This is my first company" or upload.
  Future<void> _openDocSheet(DetailsDocument x) async {
    final pick = await showModalBottomSheet<_DocChoice>(
      context: context,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (_) => _DocSheet(doc: x),
    );
    if (pick == null || !mounted) return;
    if (pick == _DocChoice.upload) return _upload(x);
    setState(() => _uploading = x.key);
    try {
      widget.onChanged(await widget.api.markFirstJob(x.key));
      if (mounted) showAppToast(context, 'Noted: this is your first company');
    } catch (e) {
      if (mounted) showAppToast(context, '$e');
    } finally {
      if (mounted) setState(() => _uploading = null);
    }
  }
}

enum _DocChoice { upload, firstJob }

class _DocSheet extends StatelessWidget {
  const _DocSheet({required this.doc});

  final DetailsDocument doc;

  @override
  Widget build(BuildContext context) {
    final note = doc.status == DetailsStatus.sentBack ? doc.hrNote : null;
    final firstJob = doc.firstJobChoice && doc.status == DetailsStatus.todo;
    ButtonStyle style({required bool filled}) =>
        (filled
                ? FilledButton.styleFrom(
                    backgroundColor: OnbColors.primary,
                    minimumSize: const Size.fromHeight(48),
                  )
                : OutlinedButton.styleFrom(
                    foregroundColor: OnbColors.primary,
                    minimumSize: const Size.fromHeight(48),
                    side: const BorderSide(color: Color(0xFFCDD0D7)),
                  ))
            .copyWith(
              shape: WidgetStatePropertyAll(
                RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
              ),
              textStyle: const WidgetStatePropertyAll(
                TextStyle(
                  fontFamily: 'Plus Jakarta Sans',
                  fontSize: 15,
                  fontWeight: FontWeight.w600,
                ),
              ),
            );
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 12, 20, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(
              child: Container(
                width: 40,
                height: 4,
                decoration: BoxDecoration(
                  color: _line,
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
            ),
            const SizedBox(height: 16),
            Text(
              doc.label,
              style: const TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.w700,
                color: _ink,
              ),
            ),
            if (note != null && note.isNotEmpty) ...[
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: const Color(0xFFF5F6F8),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Note from HR',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: _ink3,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      note,
                      style: const TextStyle(
                        fontSize: 14.5,
                        height: 1.4,
                        color: _ink,
                      ),
                    ),
                  ],
                ),
              ),
            ],
            const SizedBox(height: 18),
            if (firstJob) ...[
              OutlinedButton(
                key: const ValueKey('details-first-job'),
                onPressed: () => Navigator.pop(context, _DocChoice.firstJob),
                style: style(filled: false),
                child: const Text('This is my first company'),
              ),
              const SizedBox(height: 10),
            ],
            FilledButton.icon(
              key: const ValueKey('details-sheet-upload'),
              onPressed: () => Navigator.pop(context, _DocChoice.upload),
              icon: const Icon(Icons.upload_rounded, size: 18),
              label: Text(firstJob ? 'Upload payslip' : 'Upload'),
              style: style(filled: true),
            ),
          ],
        ),
      ),
    );
  }
}

class _Eyebrow extends StatelessWidget {
  const _Eyebrow(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(4, 4, 4, 8),
    child: Text(
      text,
      style: const TextStyle(
        fontSize: 11,
        fontWeight: FontWeight.w600,
        letterSpacing: 0.6,
        color: _ink3,
      ),
    ),
  );
}

class _Card extends StatelessWidget {
  const _Card({required this.children});
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => Container(
    decoration: BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(16),
      border: Border.all(color: _line),
    ),
    clipBehavior: Clip.antiAlias,
    child: Column(
      children: [
        for (final (i, c) in children.indexed) ...[
          if (i > 0) Container(height: 1, color: _line),
          c,
        ],
      ],
    ),
  );
}

/// One row: the title (and a line under it), then a status pill or a button.
class _Line extends StatelessWidget {
  const _Line({
    super.key,
    required this.title,
    this.sub,
    this.pill,
    this.action,
    this.onAction,
    this.onTap,
  });

  final String title;
  final String? sub;
  final DetailsStatus? pill;
  final String? action;
  final VoidCallback? onAction;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final under = sub;
    return InkWell(
      onTap: onTap,
      child: Container(
        constraints: const BoxConstraints(minHeight: 60),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                      color: _ink,
                    ),
                  ),
                  if (under != null && under.isNotEmpty)
                    Text(
                      under,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 13, color: _ink3),
                    ),
                ],
              ),
            ),
            if (pill case final p?) ...[
              const SizedBox(width: 8),
              _StatusPill(p),
            ],
            if (action case final a?) ...[
              const SizedBox(width: 8),
              OutlinedButton(
                onPressed: onAction,
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size(0, 40),
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  foregroundColor: OnbColors.primary,
                  side: const BorderSide(color: Color(0xFFCDD0D7)),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                  textStyle: const TextStyle(
                    fontFamily: 'Plus Jakarta Sans',
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                child: Text(a),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _StatusPill extends StatelessWidget {
  const _StatusPill(this.status);
  final DetailsStatus status;
  @override
  Widget build(BuildContext context) {
    final (label, bg, fg) = switch (status) {
      DetailsStatus.approved => (
        'Approved',
        const Color(0xFFE8F7EE),
        const Color(0xFF15803D),
      ),
      DetailsStatus.inReview => (
        'In review',
        const Color(0xFFEAF1FE),
        const Color(0xFF2563EB),
      ),
      DetailsStatus.sentBack => ('Asked again', _redTint, _red),
      DetailsStatus.todo => ('To do', const Color(0xFFFFF4E5), _amber),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: fg),
      ),
    );
  }
}

class ProfileDetailsSectionScreen extends StatefulWidget {
  const ProfileDetailsSectionScreen({
    super.key,
    required this.api,
    required this.details,
    required this.sectionKey,
  });

  final ProfileDetailsApi api;
  final ProfileDetails details;
  final String sectionKey;

  @override
  State<ProfileDetailsSectionScreen> createState() =>
      _ProfileDetailsSectionScreenState();
}

class _Nominee {
  _Nominee({String name = '', this.relation, int? share})
    : name = TextEditingController(text: name),
      share = TextEditingController(text: share == null ? '' : '$share');
  final TextEditingController name;
  String? relation;
  final TextEditingController share;
  void dispose() {
    name.dispose();
    share.dispose();
  }
}

class _ProfileDetailsSectionScreenState
    extends State<ProfileDetailsSectionScreen> {
  late final ProfileDetails _d = widget.details;
  bool _saving = false;
  final Map<String, TextEditingController> _text = {};
  final Map<String, String?> _pick = {};
  bool _permanentSame = true;
  bool _firstJob = false;
  bool _pfFirstJob = false;
  final List<_Nominee> _nominees = [];

  TextEditingController _t(String k) =>
      _text.putIfAbsent(k, TextEditingController.new);
  String _v(String k) => _t(k).text.trim();
  DetailsSection get _s =>
      _d.sections.firstWhere((s) => s.key == widget.sectionKey);

  @override
  void initState() {
    super.initState();
    _fill();
  }

  @override
  void dispose() {
    for (final t in _text.values) {
      t.dispose();
    }
    for (final n in _nominees) {
      n.dispose();
    }
    super.dispose();
  }

  /// The form starts from what was sent, else from what the record knows.
  void _fill() {
    String? s(Map<String, dynamic> m, String k) =>
        m[k] is String && (m[k] as String).isNotEmpty ? m[k] as String : null;
    void put(String k, String? v) {
      if (v != null) _t(k).text = v;
    }

    final pre = _d.prefill;
    final personal = _d.value('personal');
    put('fullName', s(personal, 'fullName') ?? s(pre, 'fullName'));
    put('nationality', s(personal, 'nationality') ?? 'Indian');
    _pick['dob'] = s(personal, 'dob') ?? s(pre, 'dob');
    _pick['gender'] = s(personal, 'gender') ?? s(pre, 'gender');
    _pick['maritalStatus'] = s(personal, 'maritalStatus');
    final contact = _d.value('contact');
    put('mobile', s(contact, 'mobile') ?? s(pre, 'mobile'));
    for (final p in ['current', 'permanent']) {
      final a = contact[p] is Map
          ? (contact[p] as Map).cast<String, dynamic>()
          : const <String, dynamic>{};
      for (final k in ['line', 'city', 'state', 'pin']) {
        put('$p.$k', s(a, k));
      }
    }
    _permanentSame = contact['permanentSame'] != false;
    final ec = _d.value('emergencyContact');
    put('ecName', s(ec, 'name'));
    put('ecPhone', s(ec, 'phone'));
    _pick['ecRelation'] = s(ec, 'relation');
    final edu = _d.value('education');
    _pick['qualification'] = s(edu, 'qualification');
    put('institution', s(edu, 'institution'));
    put('year', s(edu, 'year'));
    final exp = _d.value('experience');
    _firstJob = exp['firstJob'] == true;
    final jobs = exp['jobs'] is List
        ? (exp['jobs'] as List).whereType<Map>().toList()
        : const <Map>[];
    if (jobs.isNotEmpty) {
      final j = jobs.first.cast<String, dynamic>();
      for (final k in ['company', 'role', 'from', 'to']) {
        put('job.$k', s(j, k));
      }
    }
    final bank = _d.value('bank');
    for (final k in ['holderName', 'ifsc', 'bankName']) {
      put(k, s(bank, k));
    }
    if (_v('holderName').isEmpty) put('holderName', s(pre, 'fullName'));
    _pfFirstJob = bank['firstJob'] == true;
    for (final n
        in (bank['nominees'] is List ? bank['nominees'] as List : const [])) {
      if (n is Map) {
        _nominees.add(
          _Nominee(
            name: '${n['name'] ?? ''}',
            relation: n['relation'] as String?,
            share: (n['share'] as num?)?.toInt(),
          ),
        );
      }
    }
    if (_nominees.isEmpty) _nominees.add(_Nominee(share: 100));
  }

  Map<String, Object?> _body() {
    Map<String, Object?> address(String p) => {
      'line': _v('$p.line'),
      'city': _v('$p.city'),
      'state': _v('$p.state'),
      'pin': _v('$p.pin'),
    };
    return switch (widget.sectionKey) {
      'personal' => {
        'fullName': _v('fullName'),
        'dob': _pick['dob'],
        'gender': _pick['gender'],
        'maritalStatus': _pick['maritalStatus'],
        'nationality': _v('nationality'),
      },
      'contact' => {
        'mobile': _v('mobile'),
        'current': address('current'),
        'permanentSame': _permanentSame,
        if (!_permanentSame) 'permanent': address('permanent'),
      },
      'emergency' => {
        'name': _v('ecName'),
        'relation': _pick['ecRelation'],
        'phone': _v('ecPhone'),
      },
      'education' => {
        'qualification': _pick['qualification'],
        'institution': _v('institution'),
        'year': _v('year'),
        'firstJob': _firstJob,
        if (!_firstJob)
          'jobs': [
            {
              'company': _v('job.company'),
              'role': _v('job.role'),
              'from': _v('job.from'),
              'to': _v('job.to'),
            },
          ],
      },
      'bank' => {
        'holderName': _v('holderName'),
        'bankName': _v('bankName'),
        'ifsc': _v('ifsc'),
        'accountNumber': _v('accountNumber'),
        'accountNumberAgain': _v('accountNumberAgain'),
        'firstJob': _pfFirstJob,
        if (!_pfFirstJob) 'uan': _v('uan'),
        'nominees': [
          for (final n in _nominees)
            {
              'name': n.name.text.trim(),
              'relation': n.relation,
              'share': int.tryParse(n.share.text.trim()) ?? 0,
            },
        ],
      },
      _ => {'aadhaar': _v('aadhaar'), 'pan': _v('pan')},
    };
  }

  Future<void> _send() async {
    setState(() => _saving = true);
    try {
      final next = await widget.api.saveSection(widget.sectionKey, _body());
      if (!mounted) return;
      showAppToast(context, 'Sent to HR');
      Navigator.of(context).pop(next);
    } catch (e) {
      if (mounted) showAppToast(context, '$e');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _pickDob() async {
    final now = DateTime.now();
    final day = await showDatePicker(
      context: context,
      initialDate:
          DateTime.tryParse(_pick['dob'] ?? '') ?? DateTime(now.year - 25),
      firstDate: DateTime(now.year - 90),
      lastDate: DateTime(now.year - 14),
    );
    if (day != null && mounted) {
      setState(
        () => _pick['dob'] =
            '${day.year}-${day.month.toString().padLeft(2, '0')}-${day.day.toString().padLeft(2, '0')}',
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = _s;
    final locked = s.status == DetailsStatus.approved;
    return Scaffold(
      backgroundColor: OnbColors.screen,
      appBar: AppBar(
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.white,
        elevation: 0,
        centerTitle: true,
        title: Text(s.title, style: OnbText.screenTitle),
        leading: IconButton(
          tooltip: 'Back',
          icon: const Icon(Icons.arrow_back_rounded, color: _ink),
          onPressed: () => Navigator.of(context).pop(),
        ),
      ),
      body: SafeArea(
        top: false,
        child: JPage(
          children: [
            if (s.status == DetailsStatus.sentBack &&
                (s.hrNote ?? '').isNotEmpty)
              DetailsNote(
                key: const ValueKey('details-note'),
                text: 'HR: ${s.hrNote}',
                tone: DetailsTone.amber,
              ),
            if (locked)
              const DetailsNote(
                key: ValueKey('details-locked'),
                text: 'Approved by HR. To change anything, ask HR.',
                tone: DetailsTone.done,
              ),
            if (s.status == DetailsStatus.inReview)
              const DetailsNote(
                key: ValueKey('details-in-review'),
                text: 'With HR. You can still change it until they approve it.',
              ),
            if (locked)
              DetailsCard(rows: _readRows())
            else ...[
              ..._form(),
              OnbPrimaryButton(
                key: const ValueKey('details-send'),
                label: 'Send to HR',
                busy: _saving,
                onTap: _send,
              ),
            ],
          ],
        ),
      ),
    );
  }

  List<Widget> _form() => switch (widget.sectionKey) {
    'personal' => [
      DetailsInput(
        label: 'Full name, as on your ID',
        controller: _t('fullName'),
        fieldKey: const ValueKey('in-fullName'),
      ),
      DetailsPickField(
        label: 'Date of birth',
        value: _pick['dob'],
        icon: Icons.calendar_today_outlined,
        onTap: () => unawaited(_pickDob()),
      ),
      DetailsChips(
        label: 'Gender',
        options: _d.option('genders'),
        picked: _pick['gender'],
        onPick: (v) => setState(() => _pick['gender'] = v),
        keyPrefix: 'gender',
      ),
      DetailsChips(
        label: 'Marital status',
        options: _d.option('marital'),
        picked: _pick['maritalStatus'],
        onPick: (v) => setState(() => _pick['maritalStatus'] = v),
        keyPrefix: 'marital',
      ),
      DetailsInput(label: 'Nationality', controller: _t('nationality')),
    ],
    'contact' => [
      DetailsInput(
        label: 'Mobile number',
        controller: _t('mobile'),
        keyboard: TextInputType.phone,
        fieldKey: const ValueKey('in-mobile'),
      ),
      ..._address('current', 'Current address'),
      DetailsSwitch(
        label: 'My permanent address is the same',
        value: _permanentSame,
        onChanged: (v) => setState(() => _permanentSame = v),
      ),
      if (!_permanentSame) ..._address('permanent', 'Permanent address'),
    ],
    'emergency' => [
      DetailsInput(
        label: 'Name',
        controller: _t('ecName'),
        fieldKey: const ValueKey('in-ecName'),
      ),
      DetailsChips(
        label: 'Relation',
        options: _d.option('relations'),
        picked: _pick['ecRelation'],
        onPick: (v) => setState(() => _pick['ecRelation'] = v),
        keyPrefix: 'relation',
      ),
      DetailsInput(
        label: 'Mobile number',
        controller: _t('ecPhone'),
        keyboard: TextInputType.phone,
        fieldKey: const ValueKey('in-ecPhone'),
      ),
    ],
    'education' => [
      DetailsChips(
        label: 'Highest qualification',
        options: _d.option('qualifications'),
        picked: _pick['qualification'],
        onPick: (v) => setState(() => _pick['qualification'] = v),
        keyPrefix: 'qualification',
      ),
      DetailsInput(
        label: 'College, university or school',
        controller: _t('institution'),
      ),
      DetailsInput(
        label: 'Year you passed',
        controller: _t('year'),
        keyboard: TextInputType.number,
        digitsOnly: true,
      ),
      DetailsSwitch(
        label: 'This is my first job',
        value: _firstJob,
        onChanged: (v) => setState(() => _firstJob = v),
      ),
      if (!_firstJob) ...[
        DetailsInput(label: 'Last company', controller: _t('job.company')),
        DetailsInput(label: 'Your role there', controller: _t('job.role')),
        DetailsInput(label: 'Started (YYYY-MM)', controller: _t('job.from')),
        DetailsInput(label: 'Left (YYYY-MM)', controller: _t('job.to')),
      ],
    ],
    'bank' => [
      DetailsInput(
        label: 'Account holder’s name',
        controller: _t('holderName'),
      ),
      DetailsInput(label: 'Bank name', controller: _t('bankName')),
      DetailsInput(
        label: 'Account number',
        controller: _t('accountNumber'),
        keyboard: TextInputType.number,
        digitsOnly: true,
        hint: _d.value('bank')['accountLast4'] is String
            ? '•••• ${_d.value('bank')['accountLast4']}'
            : null,
      ),
      DetailsInput(
        label: 'Account number again',
        controller: _t('accountNumberAgain'),
        keyboard: TextInputType.number,
        digitsOnly: true,
      ),
      DetailsInput(label: 'IFSC', controller: _t('ifsc'), caps: true),
      DetailsSwitch(
        label: 'This is my first job (no UAN)',
        value: _pfFirstJob,
        onChanged: (v) => setState(() => _pfFirstJob = v),
      ),
      if (!_pfFirstJob)
        DetailsInput(
          label: 'UAN',
          controller: _t('uan'),
          keyboard: TextInputType.number,
          digitsOnly: true,
          hint: _d.value('bank')['uanLast4'] is String
              ? '•••• ${_d.value('bank')['uanLast4']}'
              : null,
        ),
      Text('PF nominees', style: OnbText.bodyStrong),
      for (final (i, n) in _nominees.indexed) ...[
        DetailsInput(label: 'Nominee ${i + 1} name', controller: n.name),
        DetailsChips(
          label: 'Relation',
          options: _d.option('nomineeRelations'),
          picked: n.relation,
          onPick: (v) => setState(() => n.relation = v),
          keyPrefix: 'nominee$i',
        ),
        DetailsInput(
          label: 'Share (%)',
          controller: n.share,
          keyboard: TextInputType.number,
          digitsOnly: true,
        ),
      ],
      if (_nominees.length < 5)
        TextButton(
          onPressed: () => setState(() => _nominees.add(_Nominee())),
          child: const Text('+ Add a nominee'),
        ),
    ],
    _ => [
      DetailsInput(
        label: 'Aadhaar number',
        controller: _t('aadhaar'),
        keyboard: TextInputType.number,
        digitsOnly: true,
        hint: _d.value('ids')['aadhaarLast4'] is String
            ? '•••• •••• ${_d.value('ids')['aadhaarLast4']}'
            : null,
      ),
      DetailsInput(
        label: 'PAN',
        controller: _t('pan'),
        caps: true,
        hint: _d.value('ids')['panLast4'] is String
            ? '••••••${_d.value('ids')['panLast4']}'
            : null,
      ),
    ],
  };

  List<Widget> _address(String p, String title) => [
    Text(title, style: OnbText.bodyStrong),
    DetailsInput(
      label: 'House, building and street',
      controller: _t('$p.line'),
    ),
    DetailsInput(label: 'City', controller: _t('$p.city')),
    DetailsInput(label: 'State', controller: _t('$p.state')),
    DetailsInput(
      label: 'PIN code',
      controller: _t('$p.pin'),
      keyboard: TextInputType.number,
      digitsOnly: true,
    ),
  ];

  List<(String, String?)> _readRows() {
    String? s(Map<String, dynamic> m, String k) =>
        m[k] is String && (m[k] as String).isNotEmpty ? m[k] as String : null;
    String? address(Object? a) {
      if (a is! Map) return null;
      final parts = [
        a['line'],
        a['city'],
        a['state'],
        a['pin'],
      ].whereType<String>().where((x) => x.isNotEmpty);
      return parts.isEmpty ? null : parts.join(', ');
    }

    switch (widget.sectionKey) {
      case 'personal':
        final p = _d.value('personal');
        return [
          ('Full name', s(p, 'fullName')),
          ('Date of birth', s(p, 'dob')),
          ('Gender', s(p, 'gender')),
          ('Marital status', s(p, 'maritalStatus')),
          ('Nationality', s(p, 'nationality')),
        ];
      case 'contact':
        final c = _d.value('contact');
        return [
          ('Mobile', s(c, 'mobile')),
          ('Current address', address(c['current'])),
          (
            'Permanent address',
            c['permanentSame'] == true
                ? 'Same as current'
                : address(c['permanent']),
          ),
        ];
      case 'emergency':
        final e = _d.value('emergencyContact');
        return [
          ('Name', s(e, 'name')),
          ('Relation', s(e, 'relation')),
          ('Mobile', s(e, 'phone')),
        ];
      case 'education':
        final e = _d.value('education');
        return [
          ('Highest qualification', s(e, 'qualification')),
          ('Institution', s(e, 'institution')),
          ('Year', s(e, 'year')),
        ];
      case 'bank':
        final b = _d.value('bank');
        return [
          ('Account holder', s(b, 'holderName')),
          ('Bank', s(b, 'bankName')),
          (
            'Account number',
            b['accountLast4'] is String ? '•••• ${b['accountLast4']}' : null,
          ),
          ('IFSC', s(b, 'ifsc')),
          (
            'UAN',
            b['firstJob'] == true
                ? 'First job'
                : b['uanLast4'] is String
                ? '•••• ${b['uanLast4']}'
                : null,
          ),
        ];
      default:
        final i = _d.value('ids');
        return [
          (
            'Aadhaar',
            i['aadhaarLast4'] is String ? '•••• ${i['aadhaarLast4']}' : null,
          ),
          ('PAN', i['panLast4'] is String ? '••••${i['panLast4']}' : null),
        ];
    }
  }
}

// ─── What the profile shows once HR has approved it ─────────────────────────

/// Whether "Documents and details" has anything left to show under Work
/// detail: something to send, something with HR, or a document to give if
/// they have it. Once everything is approved it goes, and the answers read
/// as Work detail rows.
bool profileDetailsHasOpenItems(ProfileDetails d) =>
    d.enabled &&
    (d.sections.any((s) => s.status != DetailsStatus.approved) ||
        d.documents.any((x) => x.status != DetailsStatus.approved));

/// One Work detail row from an approved answer.
typedef ApprovedDetailRow = ({IconData icon, String label, String value});

/// The approved answers as Work detail rows, in the order a profile reads:
/// who they are, how to reach them, who to call, what they studied and where
/// they worked, their IDs, then bank and PF. Secrets only as their last four.
List<ApprovedDetailRow> approvedDetailRows(
  ProfileDetails d, {
  bool hasBirthday = false,
}) {
  bool ok(String key) =>
      d.sections.any((s) => s.key == key && s.status == DetailsStatus.approved);
  String? s(Map<String, dynamic> m, String k) =>
      m[k] is String && (m[k] as String).trim().isNotEmpty
      ? (m[k] as String).trim()
      : null;
  String? join(Iterable<String?> parts, [String by = ' · ']) {
    final kept = parts.whereType<String>().where((x) => x.isNotEmpty).toList();
    return kept.isEmpty ? null : kept.join(by);
  }

  String? address(Object? a) => a is Map
      ? join(
          [
            a['line'],
            a['city'],
            a['state'],
            a['pin'],
          ].map((x) => x is String ? x : null),
          ', ',
        )
      : null;
  String? day(String? iso) {
    final t = DateTime.tryParse(iso ?? '');
    if (t == null) return iso;
    const m = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    return '${t.day} ${m[t.month - 1]} ${t.year}';
  }

  // '2016-07' → 'Jul 2016'.
  String? month(String? ym) {
    final m = RegExp(r'^(\d{4})-(\d{2})').firstMatch(ym ?? '');
    final i = int.tryParse(m?.group(2) ?? '') ?? 0;
    if (m == null || i < 1 || i > 12) return ym;
    const names = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    return '${names[i - 1]} ${m.group(1)}';
  }

  final rows = <ApprovedDetailRow>[];
  void add(IconData icon, String label, String? value) {
    if (value != null && value.isNotEmpty) {
      rows.add((icon: icon, label: label, value: value));
    }
  }

  if (ok('personal')) {
    final p = d.value('personal');
    if (!hasBirthday) {
      add(Icons.cake_outlined, 'Date of birth', day(s(p, 'dob')));
    }
    add(Icons.person_outline_rounded, 'Gender', s(p, 'gender'));
    add(Icons.favorite_border_rounded, 'Marital status', s(p, 'maritalStatus'));
    add(Icons.flag_outlined, 'Nationality', s(p, 'nationality'));
  }
  if (ok('contact')) {
    final c = d.value('contact');
    add(Icons.phone_outlined, 'Mobile', s(c, 'mobile'));
    add(Icons.home_outlined, 'Current address', address(c['current']));
    add(
      Icons.location_on_outlined,
      'Permanent address',
      c['permanentSame'] == true ? 'Same as current' : address(c['permanent']),
    );
  }
  if (ok('emergency')) {
    final e = d.value('emergencyContact');
    add(
      Icons.emergency_outlined,
      'Emergency contact',
      join([s(e, 'name'), s(e, 'relation'), s(e, 'phone')]),
    );
  }
  if (ok('education')) {
    final e = d.value('education');
    add(
      Icons.school_outlined,
      'Education',
      join([s(e, 'qualification'), s(e, 'institution'), s(e, 'year')]),
    );
    final x = d.value('experience');
    final jobs = x['jobs'] is List
        ? (x['jobs'] as List).whereType<Map>().toList()
        : const <Map>[];
    if (x['firstJob'] == true) {
      add(Icons.work_outline_rounded, 'Experience', 'First job');
    } else {
      for (final j in jobs) {
        final m = j.cast<String, dynamic>();
        add(
          Icons.work_outline_rounded,
          'Previous company',
          join([
            join([s(m, 'role'), s(m, 'company')], ' at '),
            join([month(s(m, 'from')), month(s(m, 'to'))], ' – '),
          ]),
        );
      }
    }
  }
  if (ok('ids')) {
    final i = d.value('ids');
    add(
      Icons.badge_outlined,
      'Aadhaar',
      i['aadhaarLast4'] is String ? '•••• •••• ${i['aadhaarLast4']}' : null,
    );
    add(
      Icons.credit_card_outlined,
      'PAN',
      i['panLast4'] is String ? '••••••${i['panLast4']}' : null,
    );
  }
  if (ok('bank')) {
    final b = d.value('bank');
    add(
      Icons.account_balance_outlined,
      'Bank account',
      join([
        s(b, 'bankName'),
        b['accountLast4'] is String ? '•••• ${b['accountLast4']}' : null,
        s(b, 'ifsc'),
      ]),
    );
    add(
      Icons.savings_outlined,
      'UAN',
      b['firstJob'] == true
          ? 'First job'
          : (b['uanLast4'] is String ? '•••• ${b['uanLast4']}' : null),
    );
    final nominees = b['nominees'] is List
        ? (b['nominees'] as List).whereType<Map>().toList()
        : const <Map>[];
    for (final n in nominees) {
      final share = n['share'] is num
          ? '${(n['share'] as num).round()}%'
          : null;
      add(
        Icons.group_outlined,
        'PF nominee',
        join([
          n['name'] is String ? n['name'] as String : null,
          n['relation'] is String ? n['relation'] as String : null,
          share,
        ]),
      );
    }
  }
  return rows;
}

/// One approved file, for the Documentation tab.
typedef ApprovedDocumentFile = ({
  String title,
  DateTime? date,
  DetailsFile file,
});

/// Every file of every approved document, a document's several files
/// numbered.
List<ApprovedDocumentFile> approvedDocumentFiles(ProfileDetails d) => [
  for (final x in d.documents.where((x) => x.status == DetailsStatus.approved))
    for (final (i, f) in x.files.indexed)
      (
        title: x.files.length > 1 ? '${x.label} (${i + 1})' : x.label,
        date: x.reviewedAt ?? x.uploadedAt,
        file: f,
      ),
];

/// '198 KB' or '1.4 MB'.
String documentSize(int bytes) {
  if (bytes <= 0) return '';
  if (bytes < 1024 * 1024) return '${(bytes / 1024).ceil()} KB';
  return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
}

/// Opens one of one's own approved files: a photo full screen, a PDF in the
/// phone's viewer (share sheet), anything else with the app that takes it.
Future<void> openProfileDocument(
  BuildContext context,
  ProfileDetailsApi api,
  ApprovedDocumentFile doc,
) async {
  try {
    final got = await api.file(doc.file.id);
    if (!context.mounted) return;
    final type = got.contentType.isNotEmpty
        ? got.contentType
        : doc.file.contentType;
    if (type.startsWith('image/')) {
      await showPhotoViewer(
        context,
        image: MemoryImage(got.bytes),
        label: doc.title,
      );
      return;
    }
    final name = doc.file.name.isNotEmpty ? doc.file.name : '${doc.title}.pdf';
    if (type == 'application/pdf') {
      await Printing.sharePdf(bytes: got.bytes, filename: name);
      return;
    }
    final dir = await getTemporaryDirectory();
    final path = '${dir.path}/${name.replaceAll(RegExp(r'[^\w.\- ]'), '_')}';
    await File(path).writeAsBytes(got.bytes, flush: true);
    if (!await launchUrl(Uri.file(path)) && context.mounted) {
      showAppToast(context, 'Could not open this document.');
    }
  } catch (e) {
    if (context.mounted) showAppToast(context, '$e');
  }
}
