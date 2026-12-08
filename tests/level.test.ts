import { describe, expect, it } from 'vitest'
import { CONFIG } from '../src/game/config'
import { ISLANDS, planStones, planWatchtowerStairs, rng } from '../src/game/world'

// Jump reach from config: apex height and flat walking distance.
const apex = CONFIG.player.jumpSpeed ** 2 / (2 * -CONFIG.player.gravity)
const airtime = (2 * CONFIG.player.jumpSpeed) / -CONFIG.player.gravity
const reach = CONFIG.player.walkSpeed * airtime

describe('level', () => {
  it('generates stepping stones that are always jumpable', () => {
    for (let a = 0; a < ISLANDS.length; a += 1) {
      for (let b = 0; b < ISLANDS.length; b += 1) {
        if (a === b) continue
        const stones = planStones(ISLANDS[a], ISLANDS[b])
        const hops = [ISLANDS[a].top, ...stones.map(s => s.top), ISLANDS[b].top]
        for (let i = 1; i < hops.length; i += 1) expect(hops[i] - hops[i - 1]).toBeLessThan(apex * 0.75)
      }
    }
    expect(reach).toBeGreaterThan(2.3 + 1)
  })

  it('rng is deterministic', () => {
    const a = rng(7)
    const b = rng(7)
    for (let i = 0; i < 5; i += 1) expect(a()).toBe(b())
  })

  it('uses shallow watchtower treads that fit autostep and leave side lanes open', () => {
    const stairs = planWatchtowerStairs()
    expect(stairs).toHaveLength(13)
    expect(Math.max(...stairs.map(step => step.size.y))).toBeLessThanOrEqual(0.34)
    expect(Math.max(...stairs.map(step => step.top))).toBe(CONFIG.base.watchtowerHeight)
    for (let i = 1; i < stairs.length; i += 1) {
      expect(stairs[i].top - stairs[i - 1].top).toBeLessThanOrEqual(0.48)
      expect(stairs[i].position.y - stairs[i].size.y / 2).toBeGreaterThanOrEqual(
        stairs[i - 1].position.y - stairs[i - 1].size.y / 2,
      )
    }

    // The tower's east edge is x=2.7 and the 1.35m-wide stair begins at x=3.375.
    // This leaves more than the player's 0.42m radius for the service lane.
    const towerEastEdge = 5.4 / 2
    const stairWestEdge = stairs[0].position.x - stairs[0].size.x / 2
    expect(stairWestEdge - towerEastEdge).toBeGreaterThan(CONFIG.player.radius)
    expect(stairs.every(step => step.size.y < 0.48)).toBe(true)
  })
})
