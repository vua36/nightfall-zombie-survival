import * as THREE from 'three'
import { RAPIER, type Physics } from '../engine/physics'
import { CONFIG } from './config'

const C = CONFIG.camera

/**
 * Third-person over-the-shoulder survival camera.
 * Keeps an unobstructed sightline past the survivor's right shoulder, supports smooth ADS zoom,
 * subtle walk/sprint head-bob, recoil shake and Rapier collision pull-in.
 */
export class FollowCamera {
  readonly camera = new THREE.PerspectiveCamera(C.fov, 1, 0.1, 400)
  yaw = 0
  pitch = 0.24
  private distance: number = C.distance
  private readonly focus = new THREE.Vector3()
  private shake = 0
  private adsBlend = 0
  private bobPhase = 0

  constructor(private readonly physics: Physics, private readonly exclude: RAPIER.Collider) {}

  addShake(amount: number): void {
    this.shake = Math.min(1, this.shake + amount)
  }

  reset(target: THREE.Vector3, yaw = this.yaw): void {
    this.yaw = yaw
    this.pitch = 0.2
    this.focus.copy(target)
    this.distance = C.distance
    this.adsBlend = 0
    this.update(target, { x: 0, y: 0 }, 1, true)
  }

  update(
    target: THREE.Vector3,
    look: { x: number; y: number },
    frameSeconds: number,
    snap = false,
    reducedMotion = false,
    opts?: { aiming?: boolean; crouching?: boolean; speed?: number; sanity?: number },
  ): void {
    const aiming = opts?.aiming ?? false
    const crouching = opts?.crouching ?? false
    const speed = opts?.speed ?? 0
    const sanity = opts?.sanity ?? 100

    this.adsBlend = snap
      ? (aiming ? 1 : 0)
      : THREE.MathUtils.damp(this.adsBlend, aiming ? 1 : 0, 12, frameSeconds)

    const targetFov = THREE.MathUtils.lerp(C.fov, Math.max(40, C.fov - 16), this.adsBlend)
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = targetFov
      this.camera.updateProjectionMatrix()
    }

    this.yaw -= look.x
    this.pitch = THREE.MathUtils.clamp(this.pitch + look.y, -0.42, C.maxPitch)

    // Over-the-right-shoulder horizontal offset so crosshair never hits the player's own head
    const rightX = Math.cos(this.yaw)
    const rightZ = -Math.sin(this.yaw)
    const shoulder = opts ? THREE.MathUtils.lerp(0.58, 0.72, this.adsBlend) : 0
    const eyeHeight = C.height * 0.45 - (crouching ? 0.34 : 0)

    if (speed > 0.4 && !reducedMotion) {
      this.bobPhase += frameSeconds * (speed > 7.5 ? 12.5 : 8.2)
    }
    const bobY = speed > 0.4 && !reducedMotion ? Math.sin(this.bobPhase) * (aiming ? 0.015 : 0.045) : 0
    const bobX = speed > 0.4 && !reducedMotion ? Math.cos(this.bobPhase * 0.5) * (aiming ? 0.01 : 0.025) : 0

    const aim = new THREE.Vector3(
      target.x + rightX * (shoulder + bobX),
      target.y + eyeHeight + bobY,
      target.z + rightZ * (shoulder + bobX),
    )

    if (snap) {
      this.focus.copy(aim)
    } else {
      const k = 1 - Math.exp(-C.follow * frameSeconds)
      const kv = 1 - Math.exp(-C.follow * 0.7 * frameSeconds)
      this.focus.x += (aim.x - this.focus.x) * k
      this.focus.z += (aim.z - this.focus.z) * k
      this.focus.y += (aim.y - this.focus.y) * kv
    }

    const dir = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      Math.cos(this.yaw) * Math.cos(this.pitch),
    )

    // Honor CONFIG.camera.distance directly (closer over-shoulder in gameplay, tighter on ADS)
    const baseDist = opts ? Math.max(2.6, C.distance * 0.66) : C.distance
    let wanted = THREE.MathUtils.lerp(baseDist, Math.max(2.0, baseDist * 0.48), this.adsBlend)

    const hit = this.physics.world.castRay(new RAPIER.Ray(this.focus, dir), wanted, true, undefined, undefined, this.exclude)
    if (hit) wanted = Math.max(1.05, hit.timeOfImpact - 0.3)

    this.distance = wanted < this.distance || snap ? wanted : THREE.MathUtils.damp(this.distance, wanted, 6, frameSeconds)

    this.camera.position.copy(this.focus).addScaledVector(dir, this.distance)
    const lookAhead = this.focus.clone().addScaledVector(dir, -18)
    this.camera.lookAt(lookAhead)

    // Camera shake from shooting/damage + subtle dread tremor when sanity is low
    const sanityTremor = sanity < 35 && !reducedMotion ? ((35 - sanity) / 35) * 0.035 : 0
    if ((this.shake > 0 || sanityTremor > 0) && !reducedMotion) {
      const s = this.shake * this.shake * 0.28 + sanityTremor
      this.camera.position.add(new THREE.Vector3((Math.random() - 0.5) * s, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s))
    }
    this.shake = Math.max(0, this.shake - frameSeconds * 2.8)
  }
}
