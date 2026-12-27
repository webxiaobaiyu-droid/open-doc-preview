//! 仅用于基准测试，复用生产断行内核，每段调用一次。
#[path = "../crates/layout/src/lib.rs"]
mod flow;

use std::cell::RefCell;

const CAPACITY: usize = 4096;
thread_local! {
    // 缓冲区前段存放各项宽度，后段交错存放每项的 (x, y) 坐标。
    static BUFFER: RefCell<[f64; 3 * CAPACITY]> = const { RefCell::new([0.; 3 * CAPACITY]) };
}

#[no_mangle]
pub extern "C" fn capacity() -> usize {
    CAPACITY
}

#[no_mangle]
pub extern "C" fn buffer() -> *mut f64 {
    BUFFER.with(|b| b.borrow_mut().as_mut_ptr())
}

#[no_mangle]
pub extern "C" fn wrap(n: usize, width: f64, height: f64, line: f64, indent: f64) {
    assert!(n <= CAPACITY);
    flow::reset(width, height);
    flow::paragraph(line, indent);
    BUFFER.with(|b| {
        let mut data = b.borrow_mut();
        for i in 0..n {
            let w = data[i];
            data[CAPACITY + i * 2] = flow::place(w);
            data[CAPACITY + i * 2 + 1] = flow::top();
        }
    });
}
