part of 'quick_actions_screen.dart';

// The bills form by week (features.billAutofill): bills fall into the week
// (Monday to Sunday) of the date on the bill; a week can carry projects, each
// with the bills of that week that belong to it. One claim goes per week,
// project and type.

typedef _Bill = (int, PickedAttachment, _BillRow);

/// The Monday of the week [date] is in.
DateTime _weekStart(DateTime date) {
  final day = DateTime(date.year, date.month, date.day);
  return day.subtract(Duration(days: day.weekday - 1));
}

/// "15 – 21 Dec", or "29 Dec – 4 Jan" across two months.
String _weekLabel(DateTime start) {
  final end = start.add(const Duration(days: 6));
  return start.month == end.month
      ? '${start.day} – ${_short(end)}'
      : '${_short(start)} – ${_short(end)}';
}

/// A PDF bill, by its name or its first bytes.
bool _isPdfBill(PickedAttachment file) =>
    file.name.toLowerCase().endsWith('.pdf') ||
    (file.bytes.length > 4 &&
        file.bytes[0] == 0x25 &&
        file.bytes[1] == 0x50 &&
        file.bytes[2] == 0x44 &&
        file.bytes[3] == 0x46);

/// The widths of the bills table's Date and Amount columns.
abstract final class _BillTableColumns {
  static const double date = 64;
  static const double amount = 96;
}

/// The bills table's heading: Bill, Date, Amount.
class _BillTableHead extends StatelessWidget {
  const _BillTableHead();

  @override
  Widget build(BuildContext context) {
    const style = TextStyle(
      color: Color(0xFF9CA3AF),
      fontSize: 11,
      fontWeight: FontWeight.w700,
      letterSpacing: .4,
    );
    return const Padding(
      padding: EdgeInsets.fromLTRB(4, 14, 0, 6),
      child: Row(
        children: [
          Expanded(child: Text('BILL', style: style)),
          SizedBox(width: 8),
          SizedBox(
            width: _BillTableColumns.date,
            child: Text('DATE', textAlign: TextAlign.center, style: style),
          ),
          SizedBox(width: 6),
          SizedBox(
            width: _BillTableColumns.amount,
            child: Padding(
              padding: EdgeInsets.only(right: 10),
              child: Text('AMOUNT', textAlign: TextAlign.right, style: style),
            ),
          ),
        ],
      ),
    );
  }
}

/// One claim the bills make: a week, a project (empty for none) and a type.
class _BillClaim {
  const _BillClaim(this.week, this.project, this.section);

  final DateTime week;
  final String project;
  final _BillSection section;
}

/// One week of bills on the form; [start] null holds the bills with no date.
class _BillWeek {
  _BillWeek(this.start, this.bills);

  final DateTime? start;

  /// Oldest first; a bill with no date at the end.
  final List<_Bill> bills;

  double get total => bills.fold(0.0, (sum, b) => sum + (b.$3.value ?? 0));

  /// The week's projects, in the order their first bill comes.
  List<String> get projects {
    final names = <String>[];
    for (final bill in bills) {
      final name = bill.$3.project;
      if (name != null && !names.contains(name)) names.add(name);
    }
    return names;
  }

  List<_Bill> billsOf(String project) => [
    for (final b in bills)
      if (b.$3.project == project) b,
  ];
}

/// The page Apply opens on where bills are read: what makes a good bill
/// photo, and the button that picks them.
class _BillsIntro extends StatelessWidget {
  const _BillsIntro({required this.most, required this.onUpload});

  final int most;
  final VoidCallback onUpload;

  @override
  Widget build(BuildContext context) {
    const ink = Color(0xFF111827);
    const grey = Color(0xFF6B7280);
    Widget step(int n, String title, String body) => Padding(
      padding: const EdgeInsets.only(top: 14),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 26,
            height: 26,
            alignment: Alignment.center,
            decoration: const BoxDecoration(
              color: Color(0xFFE6F1F7),
              shape: BoxShape.circle,
            ),
            child: Text(
              '$n',
              style: const TextStyle(
                color: Color(0xFF0571A6),
                fontSize: 13,
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    color: ink,
                    fontSize: 14.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  body,
                  style: const TextStyle(
                    color: grey,
                    fontSize: 13,
                    height: 1.4,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.fromLTRB(16, 20, 16, 18),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: const Color(0xFFEDEEF0)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Center(
                child: Container(
                  width: 64,
                  height: 64,
                  decoration: const BoxDecoration(
                    color: Color(0xFFE6F1F7),
                    shape: BoxShape.circle,
                  ),
                  child: const Icon(
                    Icons.receipt_long_rounded,
                    color: Color(0xFF0571A6),
                    size: 32,
                  ),
                ),
              ),
              const SizedBox(height: 14),
              const Text(
                'Upload your bills',
                textAlign: TextAlign.center,
                style: TextStyle(
                  color: ink,
                  fontSize: 19,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 6),
              const Text(
                'Before you start',
                textAlign: TextAlign.center,
                style: TextStyle(color: grey, fontSize: 13.5),
              ),
              const SizedBox(height: 4),
              step(
                1,
                'One bill in each photo',
                'Lay it flat in good light. Shop name, date and total should '
                    'be easy to read.',
              ),
              step(
                2,
                'Up to $most bills at once',
                'Take photos, pick them from your gallery, or choose PDFs.',
              ),
              step(
                3,
                'Check what we read',
                'Each bill\'s shop, date, amount and type fill in by '
                    'themselves. Tap any of them to correct it.',
              ),
              step(
                4,
                'Bills go by week',
                'Bills are grouped by the week on the bill. Add a project to '
                    'a week and pick the bills that belong to it.',
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        Material(
          color: const Color(0xFF0571A6),
          borderRadius: BorderRadius.circular(16),
          child: InkWell(
            key: const ValueKey('bills-upload'),
            onTap: onUpload,
            borderRadius: BorderRadius.circular(16),
            child: const SizedBox(
              height: 52,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(Icons.upload_rounded, color: Colors.white, size: 20),
                  SizedBox(width: 8),
                  Text(
                    'Upload bills',
                    style: TextStyle(
                      color: Colors.white,
                      fontSize: 16,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// A bill's picture, small; a tap opens it whole.
class _BillThumb extends StatelessWidget {
  const _BillThumb({super.key, required this.file, required this.onTap});

  static const double size = 40;

  final PickedAttachment file;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final pdf = _isPdfBill(file);
    return GestureDetector(
      onTap: onTap,
      child: Container(
        width: size,
        height: size,
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          color: pdf ? const Color(0xFFFEF3F2) : const Color(0xFFF3F4F6),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: const Color(0xFFE5E7EB)),
        ),
        child: pdf
            ? const Center(
                child: Text(
                  'PDF',
                  style: TextStyle(
                    color: Color(0xFFB42318),
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              )
            : Image.memory(
                file.bytes,
                fit: BoxFit.cover,
                cacheWidth: (size * 3).round(),
                gaplessPlayback: true,
                errorBuilder: (_, _, _) => const Icon(
                  Icons.receipt_long_outlined,
                  size: 18,
                  color: Color(0xFF9CA3AF),
                ),
              ),
      ),
    );
  }
}

/// One week on the bills form: its dates and total, its projects, what is
/// over a cap or too old, then its bills.
class _BillWeekCard extends StatelessWidget {
  const _BillWeekCard({
    super.key,
    required this.week,
    required this.warnings,
    required this.projectsOn,
    required this.open,
    required this.onOpen,
    required this.rowFor,
    required this.onAddProject,
    required this.onEditProject,
  });

  final _BillWeek week;
  final List<String> warnings;
  final bool projectsOn;
  final bool open;
  final VoidCallback onOpen;
  final Widget Function(_Bill bill) rowFor;
  final VoidCallback onAddProject;
  final ValueChanged<String> onEditProject;

  @override
  Widget build(BuildContext context) {
    const red = Color(0xFFB42318);
    final start = week.start;
    final count = week.bills.length;
    final shown = open || count <= 5 ? week.bills : week.bills.take(4);
    final noDate = start == null;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(
          color: noDate || warnings.isNotEmpty
              ? const Color(0xFFF2B8B5)
              : const Color(0xFFEDEEF0),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      noDate ? 'NO DATE YET' : 'WEEK',
                      style: TextStyle(
                        color: noDate ? red : const Color(0xFF9CA3AF),
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        letterSpacing: .4,
                      ),
                    ),
                    Text(
                      noDate ? 'Pick a date on each bill' : _weekLabel(start),
                      style: TextStyle(
                        color: noDate ? red : const Color(0xFF111827),
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
              ),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(
                    _money(week.total),
                    style: const TextStyle(
                      color: Color(0xFF111827),
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  Text(
                    '$count bill${count == 1 ? '' : 's'}',
                    style: const TextStyle(
                      color: Color(0xFF6B7280),
                      fontSize: 12.5,
                    ),
                  ),
                ],
              ),
            ],
          ),
          if (projectsOn && !noDate) ...[
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final name in week.projects)
                  _ProjectChip(
                    key: ValueKey('week-project-$name'),
                    name: name,
                    bills: week.billsOf(name),
                    onTap: () => onEditProject(name),
                  ),
                InkWell(
                  key: ValueKey('week-add-project-${start.toIso8601String()}'),
                  onTap: onAddProject,
                  borderRadius: BorderRadius.circular(999),
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 7,
                    ),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(color: const Color(0xFF0571A6)),
                    ),
                    child: const Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.add, size: 16, color: Color(0xFF0571A6)),
                        SizedBox(width: 4),
                        Text(
                          'Add project',
                          style: TextStyle(
                            color: Color(0xFF0571A6),
                            fontSize: 13,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ],
          for (final warning in warnings)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                warning,
                style: const TextStyle(
                  color: red,
                  fontSize: 12.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          const _BillTableHead(),
          for (final bill in shown) rowFor(bill),
          if (shown.length < count)
            InkWell(
              onTap: onOpen,
              child: Padding(
                padding: const EdgeInsets.only(top: 10),
                child: Text(
                  '+ ${count - shown.length} more bills',
                  style: const TextStyle(
                    color: Color(0xFF0571A6),
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// A project on a week: its name, how many bills and their total.
class _ProjectChip extends StatelessWidget {
  const _ProjectChip({
    super.key,
    required this.name,
    required this.bills,
    required this.onTap,
  });

  final String name;
  final List<_Bill> bills;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final total = bills.fold(0.0, (sum, b) => sum + (b.$3.value ?? 0));
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(999),
      child: Container(
        padding: const EdgeInsets.fromLTRB(10, 7, 8, 7),
        decoration: BoxDecoration(
          color: const Color(0xFFE6F1F7),
          borderRadius: BorderRadius.circular(999),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(
              Icons.folder_outlined,
              size: 15,
              color: Color(0xFF0571A6),
            ),
            const SizedBox(width: 5),
            Flexible(
              child: Text.rich(
                TextSpan(
                  children: [
                    TextSpan(
                      text: name,
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                    TextSpan(text: ' · ${bills.length} · ${_money(total)}'),
                  ],
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(color: Color(0xFF07466A), fontSize: 13),
              ),
            ),
            const SizedBox(width: 2),
            const Icon(Icons.edit_outlined, size: 14, color: Color(0xFF0571A6)),
          ],
        ),
      ),
    );
  }
}

/// What the project sheet decided: the name and its bills, or to remove it.
typedef _ProjectPick = ({String name, Set<int> bills, bool remove});

/// Add or change a project on one week: its name and which of the week's
/// bills are under it.
class _WeekProjectSheet extends StatefulWidget {
  const _WeekProjectSheet({
    required this.weekLabel,
    required this.bills,
    required this.suggestions,
    this.current,
    required this.onView,
  });

  final String weekLabel;
  final List<_Bill> bills;

  /// Projects named on other weeks of this upload, to reuse.
  final List<String> suggestions;

  /// The project being changed; null when adding one.
  final String? current;
  final ValueChanged<PickedAttachment> onView;

  @override
  State<_WeekProjectSheet> createState() => _WeekProjectSheetState();
}

class _WeekProjectSheetState extends State<_WeekProjectSheet> {
  late final _name = TextEditingController(text: widget.current ?? '');
  late final Set<int> _picked = {
    for (final b in widget.bills)
      if (widget.current != null && b.$3.project == widget.current) b.$1,
  };

  @override
  void initState() {
    super.initState();
    _name.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    const ink = Color(0xFF111827);
    const grey = Color(0xFF6B7280);
    final name = _name.text.replaceAll(RegExp(r'\s+'), ' ').trim();
    final ready = name.isNotEmpty && _picked.isNotEmpty;
    final total = widget.bills
        .where((b) => _picked.contains(b.$1))
        .fold(0.0, (sum, b) => sum + (b.$3.value ?? 0));
    final suggestions = [
      for (final s in widget.suggestions)
        if (s != widget.current) s,
    ];
    return Padding(
      padding: EdgeInsets.only(
        bottom: MediaQuery.of(context).viewInsets.bottom,
      ),
      child: SafeArea(
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.of(context).size.height * .86,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const SizedBox(height: 12),
              const _SheetHandle(),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      widget.current == null ? 'Add project' : 'Edit project',
                      style: const TextStyle(
                        color: ink,
                        fontSize: 18,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    Text(
                      'Week of ${widget.weekLabel}',
                      style: const TextStyle(color: grey, fontSize: 13),
                    ),
                    const SizedBox(height: 14),
                    TextField(
                      key: const ValueKey('project-name'),
                      controller: _name,
                      maxLength: 120,
                      textCapitalization: TextCapitalization.sentences,
                      decoration: InputDecoration(
                        hintText: 'Project name, e.g. Mumbai client demo',
                        counterText: '',
                        isDense: true,
                        contentPadding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 12,
                        ),
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(12),
                          borderSide: const BorderSide(
                            color: Color(0xFFE5E7EB),
                          ),
                        ),
                        enabledBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(12),
                          borderSide: const BorderSide(
                            color: Color(0xFFE5E7EB),
                          ),
                        ),
                      ),
                    ),
                    if (suggestions.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: [
                          for (final s in suggestions)
                            ActionChip(
                              label: Text(s),
                              labelStyle: const TextStyle(
                                fontSize: 12.5,
                                color: Color(0xFF07466A),
                              ),
                              backgroundColor: const Color(0xFFE6F1F7),
                              side: BorderSide.none,
                              onPressed: () => _name.text = s,
                            ),
                        ],
                      ),
                    ],
                    const SizedBox(height: 14),
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            'BILLS IN THIS PROJECT · ${_picked.length} of ${widget.bills.length}',
                            style: const TextStyle(
                              color: Color(0xFF9CA3AF),
                              fontSize: 11,
                              fontWeight: FontWeight.w700,
                              letterSpacing: .4,
                            ),
                          ),
                        ),
                        Text(
                          _money(total),
                          style: const TextStyle(
                            color: ink,
                            fontSize: 13,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              Flexible(
                child: ListView(
                  shrinkWrap: true,
                  padding: const EdgeInsets.fromLTRB(8, 4, 8, 4),
                  children: [
                    for (final bill in widget.bills) _projectBillLine(bill),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
                child: Row(
                  children: [
                    if (widget.current != null) ...[
                      TextButton(
                        key: const ValueKey('project-remove'),
                        onPressed: () => Navigator.pop<_ProjectPick>(context, (
                          name: widget.current!,
                          bills: const <int>{},
                          remove: true,
                        )),
                        child: const Text(
                          'Remove project',
                          style: TextStyle(
                            color: Color(0xFFB42318),
                            fontFamily: 'Plus Jakarta Sans',
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                    ],
                    Expanded(
                      child: Material(
                        color: ready
                            ? const Color(0xFF0571A6)
                            : const Color(0xFF96B7C7),
                        borderRadius: BorderRadius.circular(14),
                        child: InkWell(
                          key: const ValueKey('project-save'),
                          onTap: ready
                              ? () => Navigator.pop<_ProjectPick>(context, (
                                  name: name,
                                  bills: _picked,
                                  remove: false,
                                ))
                              : null,
                          borderRadius: BorderRadius.circular(14),
                          child: SizedBox(
                            height: 46,
                            child: Center(
                              child: Text(
                                _picked.isEmpty
                                    ? 'Pick its bills'
                                    : 'Save · ${_picked.length} bill${_picked.length == 1 ? '' : 's'}',
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 15,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _projectBillLine(_Bill bill) {
    final row = bill.$3;
    final picked = _picked.contains(bill.$1);
    final elsewhere = row.project != null && row.project != widget.current
        ? row.project
        : null;
    return InkWell(
      key: ValueKey('project-bill-${bill.$1}'),
      onTap: () => setState(
        () => picked ? _picked.remove(bill.$1) : _picked.add(bill.$1),
      ),
      borderRadius: BorderRadius.circular(12),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
        child: Row(
          children: [
            Icon(
              picked ? Icons.check_box_rounded : Icons.check_box_outline_blank,
              color: picked ? const Color(0xFF0571A6) : const Color(0xFF9CA3AF),
              size: 22,
            ),
            const SizedBox(width: 8),
            _BillThumb(file: bill.$2, onTap: () => widget.onView(bill.$2)),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    row.vendor ?? 'Bill ${bill.$1 + 1}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      color: Color(0xFF111827),
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  Text(
                    [
                      if (row.date != null) _short(row.date!),
                      ?row.type,
                      if (elsewhere != null) 'now in $elsewhere',
                    ].join(' · '),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      color: Color(0xFF6B7280),
                      fontSize: 12,
                    ),
                  ),
                ],
              ),
            ),
            Text(
              row.value == null ? '—' : _money(row.value!),
              style: const TextStyle(
                color: Color(0xFF111827),
                fontSize: 14,
                fontWeight: FontWeight.w700,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
