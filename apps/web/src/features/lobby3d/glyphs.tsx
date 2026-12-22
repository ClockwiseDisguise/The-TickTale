import type { Lobby3DEntryId } from './entries';

// One silhouette for the dial texture, detail mask and compact navigation.
// Even-odd cutouts let the scene show through the engraved details.
const VIEW_BOX = '0 0 48 48';
const EMBLEMS: Record<Lobby3DEntryId, string> = {
  play: `
    M24 1 28 8 26 8 39 19 35 19 35 39 39 39 42 45 6 45 9 39 13 39 13 19 9 19 22 8 20 8Z
    M24 16a8 8 0 1 0 0 16 8 8 0 1 0 0-16Z
    M23 18h2v5.4l4 2.4-1.3 2.2-4.7-3Z
    M21 40v-2q0-2 3-4 3 2 3 4v2Z`,
  storyteller: `
    M3 9Q13 6 22 12V42Q14 36 3 38Z
    M26 12Q35 6 45 9V38Q34 36 26 42Z
    M7 15Q12 14 18 17V20Q12 17 7 18Z
    M7 23Q12 22 18 25V28Q12 25 7 26Z
    M35 14Q36 22 42 23Q36 24 35 32Q34 24 28 23Q34 22 35 14Z`,
  simulation: `
    M1 11 16 6 13 11 16 34 12 40Z
    M15 4 36 3 35 7 21 7 17 35Z
    M24 8 46 12 40 46 18 42Z
    M31 15 34 22 40 27 33 30 28 37 25 29 21 25 28 22Z`,
  wiki: `
    M24 1 30 18 47 24 30 30 24 47 18 30 1 24 18 18Z
    M24 10V24H38L28 20Z M10 24H24V38L20 28Z
    M7 7 17 12 12 17Z M41 7 36 17 31 12Z
    M7 41 12 31 17 36Z M41 41 31 36 36 31Z`,
  resume: `
    M4 44V40H8V23Q8 10 24 2Q40 10 40 23V40H44V44Z
    M14 40V23Q14 14 24 9Q34 14 34 23V40Z
    M17 25 25 17V22H31V28H25V33Z`,
  friends: `
    M15 9a7 7 0 1 0 0 14 7 7 0 1 0 0-14Z
    M33 9a7 7 0 1 0 0 14 7 7 0 1 0 0-14Z
    M2 36Q4 26 15 26Q26 26 28 36L15 42Z
    M25 28Q28 26 33 26Q44 26 46 36L33 42 27 39 32 37Q30 31 25 28Z`,
  profile: `
    M24 2 43 12V34L24 46 5 34V12Z
    M24 7 39 15V32L24 41 9 32V15Z
    M24 12a6 6 0 1 0 0 12 6 6 0 1 0 0-12Z
    M14 31Q24 21 34 31L24 37Z`,
  scripts: `
    M24 2a8 8 0 0 1 8 8V12L43 19 38 22 35 36 39 39 24 46 9 39 13 36 10 22 5 19 16 12V10A8 8 0 0 1 24 2Z
    M20 11 24 9 28 11V10A4 4 0 0 0 20 10Z
    M15 21 24 17 33 21 30 35 24 38 18 35Z
    M24 20Q25 26 30 27Q25 28 24 34Q23 28 18 27Q23 26 24 20Z`,
  settings: `
    M20 2H28L29 8 32 9 37 6 42 11 39 16 40 19 46 20V28
    L40 29 39 32 42 37 37 42 32 39 29 40 28 46H20
    L19 40 16 39 11 42 6 37 9 32 8 29 2 28V20
    L8 19 9 16 6 11 11 6 16 9 19 8Z
    M24 13a11 11 0 1 0 0 22 11 11 0 1 0 0-22Z
    M24 17 30 24 24 31 18 24Z`,
  admin: `
    M24 2Q31 8 43 9L41 24Q39 37 24 46Q9 37 7 24L5 9Q17 8 24 2Z
    M24 12A7 7 0 0 0 21 25.3L19 34H29L27 25.3A7 7 0 0 0 24 12Z`,
  about: `
    M24 1 46 24 24 47 2 24Z M24 7 40 24 24 41 8 24Z
    M24 11 28 15 24 19 20 15Z M18 21H27V30L31 33H17L21 30V24Z`,
  classic: `
    M1 13 11 10V37L8 38Z M47 13 37 10V37L40 38Z
    M14 7H34V41H14Z M24 14 30 24 24 34 18 24Z`,
};

export function EntryGlyph({ id, size = 42 }: { id: Lobby3DEntryId; size?: number }) {
  return <svg className="lobby3d-glyph" width={size} height={size} viewBox={VIEW_BOX} aria-hidden="true">
    <path fill="currentColor" fillRule="evenodd" d={EMBLEMS[id]} />
  </svg>;
}

export function glyphSvg(id: Lobby3DEntryId): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="${VIEW_BOX}"><path fill="white" fill-rule="evenodd" d="${EMBLEMS[id]}"/></svg>`;
}
