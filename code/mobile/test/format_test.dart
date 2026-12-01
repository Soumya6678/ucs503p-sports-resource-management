import 'package:flutter_test/flutter_test.dart';
import 'package:sportshub/core/utils/format.dart';

void main() {
  test('money uses rupees and Indian grouping', () {
    expect(Fmt.money(1250), '₹1,250');
    expect(Fmt.money('125000.5'), '₹1,25,000.50');
    expect(Fmt.money(null), '₹0');
  });

  test('hm converts 24h backend times', () {
    expect(Fmt.hm('18:00'), '6:00 PM');
    expect(Fmt.hm('06:30'), '6:30 AM');
    expect(Fmt.hm(null), '—');
    expect(Fmt.timeRange('16:00', '18:00'), '4:00 PM – 6:00 PM');
  });

  test('timestamps are shown in India time regardless of device zone', () {
    expect(Fmt.toIst(DateTime.utc(2026, 11, 28, 12, 30)), DateTime.utc(2026, 11, 28, 18, 0));
    expect(Fmt.timestamp('2026-11-28T12:30:00.000Z'), '28 Nov 2026, 6:00 PM');
  });

  test('relative time', () {
    final now = DateTime.utc(2026, 11, 28, 12);
    expect(Fmt.relative('2026-11-28T11:59:30Z', now: now), 'just now');
    expect(Fmt.relative('2026-11-28T11:35:00Z', now: now), '25m ago');
    expect(Fmt.relative('2026-11-28T07:00:00Z', now: now), '5h ago');
    expect(Fmt.relative('2026-11-30T12:00:00Z', now: now), 'in 2d');
  });

  test('names, roles and codes', () {
    expect(Fmt.initials('Aman Kumar Verma'), 'AV');
    expect(Fmt.initials('sneha'), 'S');
    expect(Fmt.initials(''), '?');
    expect(Fmt.initials('Mohan Lal (Maintenance)'), 'ML');
    expect(Fmt.initials('Rajesh Sharma (Sports Officer)'), 'RS');
    expect(Fmt.firstName('Rohit Sharma'), 'Rohit');
    expect(Fmt.role('SPORTS_OFFICER'), 'Sports Officer');
    expect(Fmt.humanize('PARTIALLY_RETURNED'), 'Partially returned');
    expect(Fmt.toYmd(DateTime(2026, 1, 5)), '2026-01-05');
  });

  test('greeting by hour', () {
    expect(Fmt.greeting(8), 'Good morning');
    expect(Fmt.greeting(14), 'Good afternoon');
    expect(Fmt.greeting(20), 'Good evening');
  });
}
