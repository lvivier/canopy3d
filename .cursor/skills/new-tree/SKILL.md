---
name: new-tree
description: >-
  Define, generate, and wire a new Canopy 3D tree species end to end, including
  summer and autumn foliage for trees that change color. Also use when adding
  the missing season sprig to an existing hardwood or larch. Covers chroma-keyed
  foliage and bark, PBR and procedural fallbacks, crown habit, audio, and Free
  Cut season. Use when the user invokes /new-tree or asks to add, generate, or
  define a new tree species, sprig, bark, or seasonal foliage.
disable-model-invocation: true
---

# New tree

Two jobs use this skill. Do the asset generation and every wiring site for the job you were asked to do. Do not commit unless asked. Do not add a campaign contract or a new site unless asked.

1. **New species.** One playable tree, summer sprig, bark, and an autumn sprig when it turns.
2. **Season sprig.** The missing summer or autumn sprig for an existing species that turns. No new `SpeciesId`, bark, audio, or site.

## Decide before writing

Take the common name, Latin name, and any reference photos from the request. Infer the rest.

- **Id:** `snake_case`, stable, used as the `SpeciesId`. Summer sprig id equals this id. An autumn sprig is `${id}_autumn` and is a `BotanicalSprigId` only, never a `SpeciesId`. A bloom-only crown may also have `${id}_leaves`.
- **Category:** `conifer` or `deciduous`. Evergreen broadleaf (live oak, arbutus, rhododendron, eucalyptus) is `deciduous` so it uses the broadleaf card builder. Western larch stays `conifer` with `crownShape: 'larch_spire'`.
- **Turns:** deciduous hardwoods and western larch change color. Evergreen conifers, arbutus, rhododendron, eucalyptus, and windmill palm do not. A species that turns always gets both sprigs. Do not wait for the user to ask for autumn.
- **Home site:** one existing site. Do not add a `SiteId`.

| Site | Use for |
|---|---|
| `coastal_homestead` | Coastal conifer yards |
| `misty_creek` | Riparian hardwoods. The creek is a watercourse. |
| `timber_ridge` | Big timber and old forest |
| `storm_bluff` | Exposed storm coast |
| `coastal_town` | Street and garden ornamentals. The pond is a watercourse. |
| `pacific_headland` | Oak woodland, madrone, redwood, eucalyptus |
| `kootenay_rockies` | Interior and alpine |

- **Season is on the job, not the weather.** Summer and autumn are a Free Cut session choice and a contract `season`. Select the autumn sprig only when that season is autumn and the species turns. Never key foliage off weather or site. Do not add another per-species foliage section.
- **Free Cut:** add a new species to `ALWAYS_UNLOCKED_SPECIES`. Add its home site to `ALWAYS_UNLOCKED_SITES` only if that site is not already there. Set `SANDBOX_HEIGHT_BY_SPECIES` inside `heightRange`, and `getSandboxEnvForSpecies` to the home site, a fitting `WeatherId`, and a modest wind speed.

Copy the nearest existing species and change the habit. Do not clone Garry oak's zig-zag limbs or the palm rosette unless the new tree actually grows that way.

### Autumn color

Same leaf or needle shape as summer. Change only the color. Flowering crowns (lilac, smoke tree, chokecherry) drop flowers, plumes, and fruit and show the leaf sprig.

| Species | Autumn |
|---|---|
| Bigleaf maple | Gold into orange-red |
| Red alder | Clear yellow |
| Weeping willow | Yellow-gold curtains |
| Japanese maple | Scarlet, brighter than the summer burgundy |
| Common lilac | Yellow leaves, no flowers |
| Smoke tree | Orange and burgundy leaves, no plumes |
| White poplar | Yellow, silver underside kept |
| Garry oak | Russet and brown-gold |
| Chokecherry | Red-orange leaves, no fruit or flowers |
| Cutleaf weeping birch | Butter gold. Sprig already exists |
| California red oak | Russet. Sprig already exists |
| Trembling aspen | Current sprig is the gold autumn. Generate fresh green summer |
| Western larch | Current sprig is the honey-gold autumn. Generate fresh green summer needles |

## Generate source images

Use the GenerateImage tool. This skill is an explicit request for those assets. Pass user photos as `reference_image_paths`. Use `aspect_ratio: "1:1"`. Filename only, no directory:

- `sprig-<kebab>.jpg` summer foliage
- `sprig-<kebab>-autumn.jpg` when the species turns
- `<kebab>-bark.jpg` bark tile, new species only

The processors read `/Users/luke/.cursor/projects/Users-luke-Projects-canopy3d/assets/`. After each call, confirm the file is there under the exact name registered in the script. If the tool wrote it somewhere else or as PNG, copy it into that folder with the expected filename.

**Summer sprig.** One botanical sprig, stem at the bottom, filling the frame. Flat pure magenta background `#FF00FF`. No ground, pot, text, or cast shadow. No magenta in the leaves, needles, flowers, or stem. Leaves large enough to read after a 1024 cover crop.

**Autumn sprig.** Same species, same leaf or needle shape, same stem-at-bottom framing. Flat pure cyan background `#00FFFF`. No cyan in the subject. Describe only the color in the table above.

**Bark.** Frame-filling bark surface only. No sky, leaves, or trunk silhouette. Even lighting. The diagnostic feature (furrows, peels, lenticel eyes, plates) repeats across the tile. Square. Skip this on a season-sprig job.

If a sprig must keep real white or silver (leaf undersides, not the background), set `preserveWhite: true` on that `SPRIGS` entry.

When the existing live sprig is already the autumn look (trembling aspen, western larch), generate the summer source, keep the current processed art as `${id}_autumn`, and point the live `SpeciesId` config at the new green sprig. Do not regenerate the gold photo.

## Process assets

Register the new rows first, then run from the repo root:

```bash
node scripts/process-foliage-sprigs.mjs <species_id> [<species_id>_autumn]
node scripts/process-pbr-assets.mjs
```

Skip the bark script on a season-sprig job.

Foliage accepts ids and only processes those rows. Bark has no filter: it reprocesses every custom tile, skips Poly Haven JPGs already converted, and rewrites `public/assets/manifest.json`. A libvips CPU warning with exit 0 is fine.

Foliage coverage printed by the script should land roughly in the 15–45% range. Near 0% or near 100% means the chroma key failed; regenerate that source. Open `public/assets/foliage/<id>/sprig.webp` and confirm the subject is intact and the key color is gone.

Bark `CUSTOM_TILES` mode is one of `fissured_bark`, `aspen_eye` (horizontal lenticels and diamond eyes), or `peeling_arbutus`. Do not invent a mode. `seamless: true`. Optional `brighten` only when the tile crushes to black.

## Wire a new species

`Record<SpeciesId, …>` is exhaustive. Insert the new key without deleting an existing one. `npx tsc --noEmit` must pass.

1. `src/types.ts` — `SpeciesId`. Add a `barkStyle` and `crownShape` only when no existing value matches.
2. `src/data/species.ts` — full `SpeciesSpec`: display name, Latin, category, description, arborist tip, bark hexes, heartwood, sapwood, foliage colors, `woodDensity`, `timberValuePerMeter`, `heightRange`, `radiusRatio`, `buttressFlare`, `crownShape`. Foliage colors describe summer. Mention autumn in the description only.
3. `scripts/process-foliage-sprigs.mjs` — `SPRIGS` row per source. Summer key `magenta`, autumn key `cyan`. `normalStrength` about 1.35–1.55 for broadleaf, higher for stiff needles.
4. `scripts/process-pbr-assets.mjs` — `CUSTOM_TILES` row, id `<species_id>_bark`.
5. `src/graphics/FoliageCardBuilder.ts`
   - Add the summer id, and `${id}_autumn` when it turns, to `BotanicalSprigId`.
   - Add `SPRIG_CONFIGS` entries. The summer config's key must equal the `SpeciesId`, or `isBotanicalPrototypeSpecies` is false and the tree gets no botanical crown.
   - Broadleaf: `anchor: 'bottom'` plus `broadleafHabit`. Conifer, including larch: `coniferHabit`.
   - Copy the summer habit onto the autumn config. Change `tintPalette` only.
   - `tintPalette` multiplies the photo. Match the real leaf color. Pale tints wash a dark glossy sprig out to silver; fix the tint, roughness, and `sssStrength` instead of regenerating the sprig.
   - Resolve the live sprig in one place used by `getFoliageParticleSprite` and `createTreeBotanicalContext`: autumn id when `autumnFoliage` is true and the species turns, otherwise the summer id. Do not add another species-specific `if`. `TreeBotanicalContext.speciesId` stays the `SpeciesId`. Never compare it to the autumn sprig id.
   - A flowering crown in autumn uses the leaf sprig and skips bloom cards.
   - A custom cluster branch (`ctx.speciesId === '…'`) is only for a habit the shared broadleaf or conifer builder cannot make, such as the birch curtain.
6. `src/graphics/PbrAssetManager.ts` — `PbrTextureId` and `SPECIES_BARK_PROFILES` (`textureId`, near-white `tint` unless the albedo must be recolored, `normalScale`, `roughness`, `aoIntensity`, `metersPerTileV`, `mossAffinity`, `wetSheen`).
7. `src/graphics/ProceduralTextures.ts` — a fallback branch for a new `barkStyle`, using `barkPrimary` and `barkSecondary`.
8. `src/graphics/TreeGenerator.ts` — habit next to the closest species: branch count, height bands, azimuth, `widthSpread`, pitch, second-segment pitch, dome `clusterCount`, `domeRadius`, `folScale`, and vertical squash. Pass `spec.autumnFoliage === true` into the resolver. Do not infer autumn from weather or site.
9. `src/audio/AudioEngine.ts` — put the id in exactly one of `isStringy`, `isBrittlePop`, `isDenseHardwood`, or `isGiant`. Override `foliageBrightness` and `leafFlutter` only when the category default is wrong.
10. `src/data/contracts.ts` — sandbox height, unlock list, site unlock if needed, and sandbox environment. Free Cut stores one `season` for the session. Trees that turn get `autumnFoliage` from that season. Trees that do not turn omit it.
11. `src/ui/UIManager.ts` — the season control is always visible and labeled Summer and Autumn. It is not hidden for evergreens, and the Autumn button is not renamed per species. Launch passes the session season through for every selected tree that turns, including a randomized mix.

`SPECIES_LIST` is `Object.values(PNW_SPECIES)`. No separate picker entry.

Limb foliage scale is `1.55 * (bLength / 3.2)` on generic deciduous limbs. A large `widthSpread` builds leaf balls that fill the camera. Keep the spread near the closest species, and judge the tree from outside the crown.

## Wire a season onto an existing species

Do steps 3 and 5 only, plus the summer/autumn retarget for aspen or larch. Leave bark, audio, habit, unlocks, and sites alone. If moving today's live sprig to `${id}_autumn` would turn an existing job green, set `season: 'autumn'` on that contract when its briefing already describes the gold crown. Leave every other contract on summer. Autumn Birch Avenue and the Kootenay larch-and-aspen job are the ones that already read as autumn.

## Verify

1. `npx tsc --noEmit`.
2. Use the running dev server, or start `npm run dev -- --port 5173 --strictPort`.
3. In the browser, open Free Cut, select the species, confirm the home site and wind, leave the season on Summer, and start.
4. The default camera can sit inside a wide crown. Zoom out with `-` and orbit with the arrow keys until the bole, bark, and full crown are in frame.
5. Confirm the HUD name, Latin name, and arborist tip. Confirm leaf shape, bark, and that the drop zone is on land.
6. Start again on Autumn. A turning species uses the autumn sprig. An evergreen stays on the summer sprig. A mixed Randomize session follows the same rule per tree.
7. If the crown looks washed out, darken `tintPalette`, raise roughness toward 0.7, and lower `sssStrength`. Reload and start a new Free Cut; a tree already built will not pick up the material change.
8. Unlock the browser when finished.
