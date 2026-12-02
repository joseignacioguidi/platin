-- ADR 0052 (issue #27): ArgentinaDatos (CAFCI) "vcp" is the value of 1.000 units. Fund prices
-- were stored as they came: from now on they are the value of one unit (vcp ÷ 1.000). The
-- valuations written with the old prices are fixed by the task fix-fund-scale, which reads the
-- moment this migration finished as its cutoff.
UPDATE "InstrumentPrice" AS p
SET price = ROUND(p.price / 1000, 6)
FROM "Instrument" AS i
WHERE i.id = p."instrumentId" AND i.source = 'ARGENTINADATOS';
