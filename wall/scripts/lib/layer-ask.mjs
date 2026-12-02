// The tall music card keeps the work layer down (it opens straight to its full 624 px), so a variant that rests the pointer on the
// card ("grow") expects no layer. A variant that expects the layer says so in its query (`layer=up`, or `layer=either` for one whose open menu may take the layer down again (whether it has by the time the page is read is not fixed)), and the area's measurement fails when the layer's mark disagrees with the query, so an accidental layer-up cannot pass a layer-hidden check and a missing layer cannot pass a layer-shown one.
// The fit run applies this to every area's variants, since the four music areas' measurements read every page of a full run.
export const askLayer = (variants) => variants;
