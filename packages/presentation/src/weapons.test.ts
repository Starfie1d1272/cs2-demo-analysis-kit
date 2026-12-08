import { describe, expect, it } from 'vitest';
import { displayWeaponName } from './weapons.js';

describe('displayWeaponName', () => {
  it('delegates canonical English weapon names and short/demo aliases to @cs2-toolkit/game-data', () => {
    expect(displayWeaponName('weapon_ak47')).toBe('AK-47');
    expect(displayWeaponName('ak47')).toBe('AK-47');
    expect(displayWeaponName('m4a4')).toBe('M4A4');
    expect(displayWeaponName('m4a1')).toBe('M4A4');
    expect(displayWeaponName('m4a1_silencer')).toBe('M4A1-S');
    expect(displayWeaponName('sg556')).toBe('SG 553');
    expect(displayWeaponName('sg553')).toBe('SG 553');
    expect(displayWeaponName('galilar')).toBe('Galil AR');
    expect(displayWeaponName('galil')).toBe('Galil AR');
    expect(displayWeaponName('deagle')).toBe('Desert Eagle');
    expect(displayWeaponName('deserteagle')).toBe('Desert Eagle');
    expect(displayWeaponName('usp_silencer')).toBe('USP-S');
    expect(displayWeaponName('usp')).toBe('USP-S');
    expect(displayWeaponName('hkp2000')).toBe('P2000');
    expect(displayWeaponName('p2000')).toBe('P2000');
    expect(displayWeaponName('cz75a')).toBe('CZ75-Auto');
    expect(displayWeaponName('cz75')).toBe('CZ75-Auto');
    expect(displayWeaponName('elite')).toBe('Dual Berettas');
    expect(displayWeaponName('taser')).toBe('Zeus x27');
    expect(displayWeaponName('zeus')).toBe('Zeus x27');
    expect(displayWeaponName('c4')).toBe('C4');
  });

  it('retains DAK Chinese utility display labels', () => {
    expect(displayWeaponName('hegrenade')).toBe('HE 手雷');
    expect(displayWeaponName('flashbang')).toBe('闪光弹');
    expect(displayWeaponName('smokegrenade')).toBe('烟雾弹');
    expect(displayWeaponName('molotov')).toBe('燃烧弹');
    expect(displayWeaponName('incgrenade')).toBe('燃烧弹');
    expect(displayWeaponName('decoy')).toBe('诱饵弹');
  });

  it('collapses all knife variants to knife and passes unknown values through normalized', () => {
    expect(displayWeaponName('weapon_knife_butterfly')).toBe('knife');
    expect(displayWeaponName('weapon_knife_widowmaker')).toBe('knife');
    expect(displayWeaponName('M9 Bayonet')).toBe('knife');
    expect(displayWeaponName('karambit')).toBe('knife');
    expect(displayWeaponName('custom_unknown_gun')).toBe('custom_unknown_gun');
    expect(displayWeaponName('7')).toBe('AK-47');
    expect(displayWeaponName('999999')).toBe('999999');
    expect(displayWeaponName('')).toBe('');
  });
});
