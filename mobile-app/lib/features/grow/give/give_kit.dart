import 'package:flutter/material.dart';

import '../grow_api.dart';
import '../grow_kit.dart';

/// Small pieces the Give screens, the manager's Team list and the reviewer
/// picker share, in the Grow look.

const giveLock = 'assets/icons/grow/give_lock.png';
const giveStar = 'assets/icons/grow/give_star.png';
const giveManagerIcon = 'assets/icons/grow/received_manager.png';
const giveTeamIcon = 'assets/icons/grow/received_team.png';
const giveStakeholdersIcon = 'assets/icons/grow/received_stakeholders.png';
const giveCollaboratorsIcon = 'assets/icons/grow/received_collaborators.png';

/// The 3D icon for a group.
String giveGroupIcon(GiveGroup g) => switch (g) {
  GiveGroup.stakeholders => giveStakeholdersIcon,
  GiveGroup.collaborators => giveCollaboratorsIcon,
  GiveGroup.self || GiveGroup.review => giveManagerIcon,
  GiveGroup.team => giveTeamIcon,
};

/// '2026-12' → 'Dec 2026'; with [long], 'December 2026'.
String giveMonthYear(String period, {bool long = false}) {
  final y = period.split('-').first;
  return '${growMonth(period, short: !long)} $y';
}

String givePeople(int n) => '$n ${n == 1 ? 'person' : 'people'}';

enum GiveTone { warning, info, success }

/// A status pill with a dot: amber while nothing is done, blue part way, green when done.
class GiveDotPill extends StatelessWidget {
  const GiveDotPill(this.text, {super.key, required this.tone});

  /// Amber at none of [total], blue part way, green at all.
  const GiveDotPill.progress(int done, int total, {Key? key, String? text})
    : this(
        text ?? '$done of $total',
        key: key,
        tone: total > 0 && done >= total
            ? GiveTone.success
            : done > 0
            ? GiveTone.info
            : GiveTone.warning,
      );

  final String text;
  final GiveTone tone;

  @override
  Widget build(BuildContext context) {
    final (bg, fg) = switch (tone) {
      GiveTone.warning => (GrowColors.amberTint, GrowColors.amber),
      GiveTone.info => (GrowColors.brandSubtle, GrowColors.brand),
      GiveTone.success => (GrowColors.greenTint, GrowColors.green),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 6,
            height: 6,
            decoration: BoxDecoration(color: fg, shape: BoxShape.circle),
          ),
          const SizedBox(width: 5),
          Text(text, style: gt(11, FontWeight.w600, fg, height: 16 / 11)),
        ],
      ),
    );
  }
}

/// A tinted line with a 3D icon: who sees what.
class GiveIconNote extends StatelessWidget {
  const GiveIconNote({
    super.key,
    required this.icon,
    required this.title,
    this.body,
  });
  final String icon;
  final String title;
  final String? body;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(
      color: GrowColors.brandSubtle,
      borderRadius: BorderRadius.circular(14),
    ),
    child: Row(
      children: [
        Image.asset(icon, width: 32, height: 32),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: gt(13, FontWeight.w600, GrowColors.ink, height: 18 / 13),
              ),
              if (body != null) ...[
                const SizedBox(height: 2),
                Text(
                  body!,
                  style: gt(
                    12,
                    FontWeight.w400,
                    GrowColors.ink2,
                    height: 17 / 12,
                  ),
                ),
              ],
            ],
          ),
        ),
      ],
    ),
  );
}

/// A score out of 5 as five dots.
class GiveDots extends StatelessWidget {
  const GiveDots(this.score, {super.key});
  final int score;

  @override
  Widget build(BuildContext context) => Semantics(
    label: '$score out of 5',
    child: ExcludeSemantics(
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (var i = 1; i <= 5; i++)
            Container(
              width: 8,
              height: 8,
              margin: const EdgeInsets.only(left: 3),
              decoration: BoxDecoration(
                color: i <= score ? GrowColors.brand : GrowColors.line,
                shape: BoxShape.circle,
              ),
            ),
        ],
      ),
    ),
  );
}

/// A grey block standing in for text while a list loads.
class GiveBone extends StatelessWidget {
  const GiveBone({super.key, required this.width, this.height = 12});
  final double width;
  final double height;

  @override
  Widget build(BuildContext context) => Container(
    width: width,
    height: height,
    decoration: BoxDecoration(
      color: GrowColors.subtle,
      borderRadius: BorderRadius.circular(6),
    ),
  );
}

/// A card-shaped placeholder: a face and two lines.
class GiveBoneRow extends StatelessWidget {
  const GiveBoneRow({super.key});

  @override
  Widget build(BuildContext context) => GrowCard(
    padding: const EdgeInsets.all(14),
    child: Row(
      children: [
        Container(
          width: 40,
          height: 40,
          decoration: const BoxDecoration(
            color: GrowColors.subtle,
            shape: BoxShape.circle,
          ),
        ),
        const SizedBox(width: 12),
        const Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            GiveBone(width: 120),
            SizedBox(height: 8),
            GiveBone(width: 80, height: 10),
          ],
        ),
      ],
    ),
  );
}
