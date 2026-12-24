// 3rs: how ImageUtils reaches organ `data` without importing it. Every texture imports ImageUtils, so an import there
// would put the geom module into programs that have no geometry at all. The first BufferAttribute constructed fills this
// in (data.js, dataBind); until then the conversion is three's own.
export const dataLink = { srgb: null }; // ( data, canvas ) => boolean: dataSRGB, behind the switch
