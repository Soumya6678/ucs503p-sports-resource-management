import 'package:flutter_test/flutter_test.dart';
import 'package:sportshub/shared/widgets/status_chip.dart';

void main() {
  // Every status value allowed by the backend's CHECK constraints (db/migrations/001_init.sql).
  const backendStatuses = [
    'ACTIVE',
    'PENDING_APPROVAL',
    'DEACTIVATED',
    'PENDING',
    'APPROVED',
    'REJECTED',
    'ARCHIVED',
    'DRAFT',
    'OPEN',
    'CLOSED',
    'FINALIZED',
    'CANCELLED',
    'APPLIED',
    'WITHDRAWN',
    'SELECTED',
    'ACCEPTED',
    'DECLINED',
    'EXPIRED',
    'REMOVED',
    'LEFT',
    'WAITLISTED',
    'ISSUED',
    'PARTIALLY_RETURNED',
    'OVERDUE',
    'RETURNED',
    'LOST',
    'GOOD',
    'DAMAGED',
    'DESTROYED',
    'UNPAID',
    'PAID',
    'WAIVED',
    'INACTIVE',
    'CONFIRMED',
    'CANCELLED_BY_BLOCK',
    'NO_SHOW',
    'COMPLETED',
    'REPORTED',
    'ASSIGNED',
    'IN_PROGRESS',
    'REPAIRED',
    'IRREPARABLE',
    'IN_REVIEW',
    'RESOLVED',
    'NOT_SENT',
    'SENT',
    'FAILED',
  ];

  test('every backend status has a readable label', () {
    for (final s in backendStatuses) {
      final label = StatusStyle.label(s);
      expect(label, isNot(contains('_')), reason: s);
      expect(label.isNotEmpty, isTrue);
    }
  });

  test('tones follow meaning', () {
    expect(StatusStyle.tone('CONFIRMED'), Tone.success);
    expect(StatusStyle.tone('ISSUED'), Tone.info);
    expect(StatusStyle.tone('WAITLISTED'), Tone.warning);
    expect(StatusStyle.tone('OVERDUE'), Tone.warning);
    expect(StatusStyle.tone('NO_SHOW'), Tone.danger);
    expect(StatusStyle.tone('EXPIRED'), Tone.neutral);
    expect(StatusStyle.tone('SOMETHING_NEW'), Tone.neutral);
  });

  test('special labels', () {
    expect(StatusStyle.label('CANCELLED_BY_BLOCK'), 'Cancelled (blocked)');
    expect(StatusStyle.label('PENDING_APPROVAL'), 'Awaiting approval');
    expect(StatusStyle.label('NO_SHOW'), 'No-show');
  });
}
