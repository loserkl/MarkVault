import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SQL_ESCAPE_OPTIONS,
  isValidSqlNumber,
  reverseExtractSqlIn,
  transformColumnToSql
} from '../src/renderer/src/utils/sqlEscapeTool'

describe('SQL IN Tool — dedupe-only and practical enhancements', () => {
  it('supports dedupe-lines (仅去重) outputting clean one-per-line values ready to paste back into Excel', () => {
    const raw = "  SO001 \n'SO002'\nSO001\n\nSO003\n\"SO002\"\n"
    const res = transformColumnToSql(raw, {
      ...DEFAULT_SQL_ESCAPE_OPTIONS,
      preset: 'dedupe-lines'
    })
    expect(res.output).toBe('SO001\nSO002\nSO003')
    expect(res.rawCount).toBe(5)
    expect(res.removedDuplicates).toBe(2)
    expect(res.duplicateEntries).toEqual([
      { value: 'SO001', count: 2 },
      { value: 'SO002', count: 2 }
    ])
  })

  it('supports duplicates-only (仅重复项) with optional Excel 2-column count output and case-insensitive dedupe', () => {
    const raw = 'so001\nSO001\nSO002\nSO003\nso001\nSO002'
    const plain = transformColumnToSql(raw, {
      ...DEFAULT_SQL_ESCAPE_OPTIONS,
      preset: 'duplicates-only',
      caseInsensitiveDedupe: true,
      showDuplicateCount: false
    })
    expect(plain.output).toBe('so001\nSO002')
    expect(plain.items).toEqual(['so001', 'SO002'])

    const withCounts = transformColumnToSql(raw, {
      ...DEFAULT_SQL_ESCAPE_OPTIONS,
      preset: 'duplicates-only',
      caseInsensitiveDedupe: true,
      showDuplicateCount: true
    })
    expect(withCounts.output).toBe('so001\t3\nSO002\t2')
  })

  it('generates WHERE NOT IN with AND connector across multiple chunks (avoiding classic OR logic bug)', () => {
    const res = transformColumnToSql('A\nB\nC\nD', {
      ...DEFAULT_SQL_ESCAPE_OPTIONS,
      preset: 'where-in-str',
      columnName: 'bill_no',
      negateIn: true,
      chunkSize: 2
    })
    expect(res.batches).toEqual([
      "bill_no NOT IN ('A', 'B')",
      "bill_no NOT IN ('C', 'D')"
    ])
    expect(res.output).toBe(
      "WHERE (\n  bill_no NOT IN ('A', 'B')\n  AND bill_no NOT IN ('C', 'D')\n)"
    )
  })

  it('generates OR LIKE clauses across contains, prefix, and suffix match modes with quote escaping', () => {
    const contains = transformColumnToSql("O'Brien\nSO2026", {
      ...DEFAULT_SQL_ESCAPE_OPTIONS,
      preset: 'where-like',
      columnName: 'remark',
      likeMatchMode: 'contains'
    })
    expect(contains.output).toBe("WHERE (\n  remark LIKE '%O''Brien%'\n  OR remark LIKE '%SO2026%'\n)")

    const prefix = transformColumnToSql('SKU01', {
      ...DEFAULT_SQL_ESCAPE_OPTIONS,
      preset: 'where-like',
      columnName: 'sku',
      likeMatchMode: 'prefix'
    })
    expect(prefix.output).toBe("WHERE sku LIKE 'SKU01%'")
  })

  it('generates batch SQL statements via sql-template supporting {v}, {raw}, {i}, {i0}', () => {
    const res = transformColumnToSql("O'Brien\nSO002", {
      ...DEFAULT_SQL_ESCAPE_OPTIONS,
      preset: 'sql-template',
      templatePattern: "-- #{i} ({i0})\nUPDATE t SET memo = '{v}' WHERE raw = '{raw}';"
    })
    expect(res.output).toContain("-- #1 (0)\nUPDATE t SET memo = 'O''Brien' WHERE raw = 'O'Brien';")
    expect(res.output).toContain("-- #2 (1)\nUPDATE t SET memo = 'SO002' WHERE raw = 'SO002';")
  })

  it('supports numeric validation/filtering, keyword include/exclude filtering, and natural numeric sorting', () => {
    const raw = '10\n2\nN/A\n100\nTEST_1\n3.5'
    const flagged = transformColumnToSql(raw, {
      ...DEFAULT_SQL_ESCAPE_OPTIONS,
      preset: 'sql-in-num'
    })
    expect(flagged.invalidNumericCount).toBe(2)
    expect(isValidSqlNumber('-42.5')).toBe(true)
    expect(isValidSqlNumber('SO001')).toBe(false)

    const numericSorted = transformColumnToSql(raw, {
      ...DEFAULT_SQL_ESCAPE_OPTIONS,
      preset: 'sql-in-num',
      onlyNumeric: true,
      sortMode: 'asc'
    })
    expect(numericSorted.output).toBe('(2, 3.5, 10, 100)')
    expect(numericSorted.filteredOutCount).toBe(2)

    const filtered = transformColumnToSql('SO001\nTEST002\nSO003\nTEST004', {
      ...DEFAULT_SQL_ESCAPE_OPTIONS,
      preset: 'dedupe-lines',
      filterMode: 'exclude',
      filterKeyword: 'test'
    })
    expect(filtered.output).toBe('SO001\nSO003')
    expect(filtered.filteredOutCount).toBe(2)
  })

  it('reverse-parses NOT IN and OR LIKE clauses back to one-per-line Excel values', () => {
    expect(reverseExtractSqlIn('WHERE id NOT IN (101, 102, 103)').items).toEqual(['101', '102', '103'])
    expect(
      reverseExtractSqlIn("WHERE (remark LIKE '%O''Brien%' OR remark LIKE '%SO2026%')").items
    ).toEqual(["O'Brien", 'SO2026'])
  })
})
