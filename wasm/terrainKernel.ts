function latticeValue(x: i32, z: i32, seed: i32): f64 {
    let hash: u32 = <u32>x * 374761393 + <u32>z * 668265263 + <u32>seed * 1442695041;
    hash = (hash ^ (hash >> 13)) * 1274126177;
    hash ^= hash >> 16;
    return <f64>(hash & 0x00ffffff) / 8388607.5 - 1.0;
}

function smooth(value: f64): f64 {
    return value * value * (3.0 - 2.0 * value);
}

function valueNoise(x: f64, z: f64, seed: i32): f64 {
    const x0 = <i32>Math.floor(x);
    const z0 = <i32>Math.floor(z);
    const tx = smooth(x - <f64>x0);
    const tz = smooth(z - <f64>z0);
    const top = latticeValue(x0, z0, seed) * (1.0 - tx) + latticeValue(x0 + 1, z0, seed) * tx;
    const bottom = latticeValue(x0, z0 + 1, seed) * (1.0 - tx) + latticeValue(x0 + 1, z0 + 1, seed) * tx;
    return top * (1.0 - tz) + bottom * tz;
}

export function modBiomeNoise(x: i32, z: i32, seed: i32): f64 {
    const px = <f64>x * 0.006;
    const pz = <f64>z * 0.006;
    return (valueNoise(px, pz, seed) + valueNoise(px * 2.0, pz * 2.0, seed) * 0.5) / 1.5;
}
