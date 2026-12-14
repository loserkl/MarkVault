#!/usr/bin/env node
'use strict'

/**
 * Repeatable negative-test harness for Step 0 Electron fault injections (Group A1 & A2).
 * Each fault runs ONLY against its own isolated synthetic copy and MUST fail with non-zero exit code,
 * zero "PASSED" banner, and a structured failure record identifying phase, build, anonymized ID, and field.
 */

const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const BASELINE_SCRIPT = path.join(__dirname, 'test-compat-baseline.cjs')

const FAULT_CASES = [
  {
    name: 'a1-truncate-and-unpin',
    expectedPhase: 'rollback_after_step_a',
    expectedBuild: 'candidate',
    expectedFieldPattern: /^notes\.(contentSha256|contentByteLength|wordCount|revision|isPinned)$/
  },
  {
    name: 'a2-noop1-bad-asset',
    expectedPhase: 'exp_noop_1',
    expectedBuild: 'candidate',
    expectedFieldPattern: /^(assetPaths|assetLoad)$/
  },
  {
    name: 'a2-noop2-bad-clipboard',
    expectedPhase: 'exp_noop_2',
    expectedBuild: 'candidate',
    expectedFieldPattern: /^(clipboardImageReadback|clipboardImageId|clipboardImageSha256)$/
  },
  {
    name: 'a2-legacy-bad-asset',
    expectedPhase: 'legacy_via_candidate',
    expectedBuild: 'candidate',
    expectedFieldPattern: /^(assetPaths|assetLoad)$/
  },
  {
    name: 'a2-missing-phase-output',
    expectedPhase: 'exp_noop_1',
    expectedBuild: 'candidate',
    expectedFieldPattern: /^phaseOutput$/
  },
  {
    name: 'a2-simulated-network-event',
    expectedPhase: 'exp_noop_1',
    expectedBuild: 'candidate',
    expectedFieldPattern: /^networkExternal$/
  },
  {
    name: 'c1-remove-api-envs',
    expectedPhase: 'exp_noop_1',
    expectedBuild: 'candidate',
    expectedFieldPattern: /^apiWorkbenchStorage$/
  }
]

function parseFailureJson(stderr) {
  const marker = '=== Step 0 Compatibility Baseline FAILED ==='
  const idx = stderr.indexOf(marker)
  if (idx < 0) return null
  const after = stderr.slice(idx + marker.length).trim()
  const startBrace = after.indexOf('{')
  const endBrace = after.lastIndexOf('}')
  if (startBrace < 0 || endBrace <= startBrace) return null
  return JSON.parse(after.slice(startBrace, endBrace + 1))
}

function main() {
  const filterArg = process.argv.slice(2).find((a) => a.startsWith('--only='))
  const onlySet = filterArg
    ? new Set(
        filterArg
          .slice('--only='.length)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      )
    : null
  const cases = onlySet ? FAULT_CASES.filter((c) => onlySet.has(c.name)) : FAULT_CASES
  assert.ok(cases.length > 0, 'No fault cases selected')

  const sharedBuildsTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-compat-fault-builds-'))
  const results = []
  try {
    for (const tc of cases) {
      console.log(`[Fault Verification] Running --inject-fault=${tc.name} ...`)
      const res = spawnSync(
        process.execPath,
        [
          BASELINE_SCRIPT,
          '--skip-vitest',
          `--builds-dir=${sharedBuildsTempRoot}`,
          `--inject-fault=${tc.name}`
        ],
        {
          encoding: 'utf8',
          timeout: 240_000
        }
      )
      if (res.error) throw res.error
      const combined = `${res.stdout || ''}\n${res.stderr || ''}`

      assert.notEqual(
        res.status,
        0,
        `Fault "${tc.name}" unexpectedly exited 0!\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`
      )
      assert.equal(
        combined.includes('=== Step 0 Compatibility Baseline PASSED ==='),
        false,
        `Fault "${tc.name}" must NEVER print PASSED banner`
      )

      const failure = parseFailureJson(res.stderr || '')
      assert.ok(
        failure && failure.status === 'FAILED',
        `Fault "${tc.name}" missing structured FAILED report in stderr:\n${res.stderr}`
      )
      assert.equal(
        failure.phase,
        tc.expectedPhase,
        `Fault "${tc.name}" failed in phase "${failure.phase}", expected "${tc.expectedPhase}"`
      )
      assert.equal(
        failure.build,
        tc.expectedBuild,
        `Fault "${tc.name}" reported build "${failure.build}", expected "${tc.expectedBuild}"`
      )
      assert.match(
        String(failure.field || ''),
        tc.expectedFieldPattern,
        `Fault "${tc.name}" reported unexpected field "${failure.field}"`
      )
      assert.ok(failure.id && typeof failure.id === 'string', `Fault "${tc.name}" missing anonymized ID`)

      results.push({
        fault: tc.name,
        exitCode: res.status,
        phase: failure.phase,
        build: failure.build,
        id: failure.id,
        field: failure.field,
        rejectedAsExpected: true
      })
    }

    console.log('\n=== Step 0 Fault Injection Self-Test PASSED (All Faults Rejected) ===')
    console.log(JSON.stringify({ totalCases: results.length, results }, null, 2))
  } finally {
    fs.rmSync(sharedBuildsTempRoot, { recursive: true, force: true })
  }
}

main()
