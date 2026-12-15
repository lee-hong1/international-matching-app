import test from 'node:test'
import assert from 'node:assert/strict'
import { frameDifference, StabilityGate, TranslationCache } from './camera-translate.ts'

test('frameDifference: identical = 0, opposite = 1', () => {
  const a = new Uint8ClampedArray([0, 0, 0, 255])
  const b = new Uint8ClampedArray([255, 255, 255, 255])
  assert.equal(frameDifference(a, a), 0)
  assert.equal(frameDifference(new Uint8ClampedArray([0, 0]), new Uint8ClampedArray([255, 255])), 1)
  assert.ok(frameDifference(a, b) > 0)
})

test('StabilityGate fires once after holdMs of stability, re-arms after change', () => {
  const g = new StabilityGate(0.05, 1000)
  assert.equal(g.push(0, 0), false)
  assert.equal(g.push(0, 500), false)
  assert.equal(g.push(0, 1000), true)
  assert.equal(g.push(0, 1500), false)
  assert.equal(g.push(0.5, 2000), false)
  assert.equal(g.push(0, 2500), false)
  assert.equal(g.push(0, 3500), true)
})

test('TranslationCache evicts oldest beyond 200', () => {
  const c = new TranslationCache()
  for (let i = 0; i < 201; i++) c.set(`k${i}`, `v${i}`)
  assert.equal(c.get('k0'), undefined)
  assert.equal(c.get('k200'), 'v200')
})
