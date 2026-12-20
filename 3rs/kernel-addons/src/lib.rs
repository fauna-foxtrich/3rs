//! 3rs addons kernel: code that only modules under examples/jsm use (today: the mesh-file parsers).
//! A separate wasm from the core kernel (3rs/kernel), sharing nothing with it: no slab, no host
//! imports. It is embedded in examples/jsm/wasm/kernel-addons.wasm.js, so a page that imports no
//! loader never downloads it, and it is compiled and instantiated on the first parse.
#![no_std]

mod parse;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    loop {}
}
