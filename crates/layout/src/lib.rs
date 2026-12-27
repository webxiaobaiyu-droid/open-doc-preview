//! 对已测宽的文本单元断行并计算分页容量。坐标以 100% 缩放下的 CSS 像素为单位。
//! 导出函数的参数顺序、标志位与边界判断需和 JavaScript 回退实现 web/flow.js 一致。
use std::cell::RefCell;

const KEEP_LINES: u32 = 1;
const WIDOW_CONTROL: u32 = 2;
const KEEP_NEXT: u32 = 4;
const EPSILON: f64 = 1e-7; // 容忍亚像素累加误差，避免刚好排满时提前换行或分页。

#[derive(Default)]
struct Layout {
    width: f64,
    height: f64,
    x: f64,
    y: f64,
    line: f64,
    page: u32,
    occupied: bool,
}

impl Layout {
    fn newline(&mut self) {
        self.x = 0.;
        self.y += self.line;
        self.occupied = false;
    }

    fn next_page(&mut self) {
        self.page += 1;
        self.x = 0.;
        self.y = 0.;
        self.occupied = false;
    }

    fn ensure_line(&mut self) {
        // 超高行也允许从页首开始，否则换页后仍会遇到同样的溢出。
        if self.y > 0. && self.y + self.line > self.height {
            self.next_page();
        }
    }

    fn place(&mut self, width: f64) -> f64 {
        // 悬挂缩进时 x 可以为负，只有实际放入过单元才算占用了这一行。
        if self.occupied && self.x + width > self.width + EPSILON {
            self.newline();
        }
        self.ensure_line();
        self.occupied = true;
        let left = self.x;
        self.x += width;
        left
    }
}

// 浏览器每次测量段落前调用 reset，清空当前 WASM 实例中的断行状态。
thread_local! { static STATE: RefCell<Layout> = RefCell::default(); }

#[no_mangle]
pub extern "C" fn reset(width: f64, height: f64) {
    STATE.with(|s| {
        *s.borrow_mut() = Layout {
            width,
            height,
            ..Default::default()
        }
    });
}

/// 设置扣除段落左右缩进后的可用宽度。
#[no_mangle]
pub extern "C" fn set_width(width: f64) {
    STATE.with(|s| s.borrow_mut().width = width);
}

#[no_mangle]
pub extern "C" fn spacing(distance: f64) {
    STATE.with(|s| s.borrow_mut().y += distance.max(0.));
}

/// 开始新段落。换页检查会清空横坐标，因此首行缩进必须在检查后设置，负值表示悬挂缩进。
#[no_mangle]
pub extern "C" fn paragraph(line: f64, indent: f64) {
    STATE.with(|s| {
        let mut l = s.borrow_mut();
        l.line = line;
        l.ensure_line();
        l.x = indent;
        l.occupied = false;
    });
}

#[no_mangle]
pub extern "C" fn newline() {
    STATE.with(|s| s.borrow_mut().newline());
}

#[no_mangle]
pub extern "C" fn page_break() {
    STATE.with(|s| s.borrow_mut().next_page());
}

/// 排入一个不可拆分的单元，返回它的左边界。调用后再读取 `top()`，以获得换行后的纵坐标。
#[no_mangle]
pub extern "C" fn place(width: f64) -> f64 {
    STATE.with(|s| s.borrow_mut().place(width))
}

#[no_mangle]
pub extern "C" fn top() -> f64 {
    STATE.with(|s| s.borrow().y)
}

#[no_mangle]
pub extern "C" fn page() -> u32 {
    STATE.with(|s| s.borrow().page)
}

/// 等高行可直接用剩余高度换算容量，再与混排行高共用分页规则。
#[no_mangle]
pub extern "C" fn fit_lines(
    remaining: f64,
    page_height: f64,
    line_height: f64,
    lines: u32,
    flags: u32,
    next_height: f64,
) -> u32 {
    if lines == 0 || line_height <= 0. {
        return lines;
    }
    let capacity = ((remaining.max(0.) + EPSILON) / line_height).floor() as u32;
    fit_measured(
        remaining,
        page_height,
        f64::from(lines) * line_height,
        lines,
        capacity,
        line_height,
        flags,
        next_height,
    )
}

/// 计算当前页可排的行数。content_height 为剩余行的总高度，capacity 为按实测行高
/// 从头依次能放下的行数。对非空段落返回 0 时，调用方需换页或移除页首段间距后重试。
#[no_mangle]
pub extern "C" fn fit_measured(
    remaining: f64,
    page_height: f64,
    content_height: f64,
    lines: u32,
    capacity: u32,
    last_height: f64,
    flags: u32,
    next_height: f64,
) -> u32 {
    if lines == 0 {
        return 0;
    }
    let fresh = remaining + EPSILON >= page_height;
    let fits_whole = content_height <= page_height + EPSILON;
    let keep_whole = flags & KEEP_LINES != 0 && fits_whole;
    let mut take = lines.min(capacity);
    if take < lines && keep_whole && !fresh {
        return 0;
    }

    // 短标题尽量和下段开头一起移到新页。长段落无法整体移动时，尝试留下末行与下段同页。
    if flags & KEEP_NEXT != 0 && next_height > 0. {
        let group = content_height + next_height;
        if group <= page_height + EPSILON && group > remaining + EPSILON && !fresh {
            return 0;
        }
        if !keep_whole
            && take == lines
            && group > remaining + EPSILON
            && lines > 1
            && last_height + next_height <= page_height + EPSILON
        {
            take -= 1;
        }
    }

    if flags & WIDOW_CONTROL != 0 && take < lines {
        if lines - take == 1 && take >= 3 {
            take -= 1;
        }
        if !fresh && (take < 2 || lines - take < 2) && (fits_whole || lines >= 4) {
            return 0;
        }
    }
    // 即使首行超高，空白整页也必须接收至少一行，否则调用方会无限翻页。
    if fresh {
        take.max(1)
    } else {
        take
    }
}

/// 返回 1 表示本页可放下，0 表示移至下页，2 表示必须拆行。
/// remaining 已扣除本页表头，仅在判断新页容量时扣除重复表头。
#[no_mangle]
pub extern "C" fn fit_rows(
    remaining: f64,
    page_height: f64,
    row_height: f64,
    header_height: f64,
) -> u32 {
    if row_height <= remaining + EPSILON {
        1
    } else if row_height + header_height.max(0.) <= page_height + EPSILON {
        0
    } else {
        2
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_line_can_hang_outside_the_body_measure() {
        reset(120., 100.);
        set_width(90.);
        paragraph(20., -10.);
        assert_eq!(place(45.), -10.);
        assert_eq!(place(55.), 35.);
        assert_eq!(place(45.), 0.);
        assert_eq!(top(), 20.);
        assert_eq!(place(50.), 0.);
        assert_eq!(top(), 40.);
    }

    #[test]
    fn keep_lines_is_relaxed_for_oversized_paragraphs() {
        assert_eq!(fit_lines(30., 80., 20., 3, KEEP_LINES, 0.), 0);
        assert_eq!(fit_lines(30., 80., 20., 7, KEEP_LINES, 0.), 1);
        assert_eq!(fit_lines(60., 80., 20., 3, KEEP_LINES, 0.), 3);
    }

    #[test]
    fn keep_measured_lines_together_only_if_they_fit_on_a_fresh_page() {
        // 20 像素的文字行后接 50 像素的图片行，本页只剩 60 像素。
        assert_eq!(fit_measured(60., 100., 70., 2, 1, 50., KEEP_LINES, 0.), 0);
        assert_eq!(fit_measured(100., 100., 70., 2, 2, 50., KEEP_LINES, 0.), 2);
        assert_eq!(fit_measured(60., 100., 110., 2, 1, 90., KEEP_LINES, 0.), 1);
    }

    #[test]
    fn keep_next_uses_the_actual_final_line_height() {
        // 两种顺序的总高度都是 90 像素，只有较矮的末行能与下段的前 40 像素一起放到新页。
        assert_eq!(fit_measured(90., 100., 90., 2, 2, 20., KEEP_NEXT, 40.), 1);
        assert_eq!(fit_measured(90., 100., 90., 2, 2, 70., KEEP_NEXT, 40.), 2);
        assert_eq!(fit_measured(70., 100., 70., 2, 2, 50., KEEP_NEXT, 30.), 0);
    }

    #[test]
    fn measured_capacity_controls_widows_and_forward_progress() {
        // 四行高度依次为 20、40、20、20，跨页时应避免任一页只留一行。
        assert_eq!(
            fit_measured(40., 100., 100., 4, 1, 20., WIDOW_CONTROL, 0.),
            0
        );
        assert_eq!(
            fit_measured(80., 100., 100., 4, 3, 20., WIDOW_CONTROL, 0.),
            2
        );
        assert_eq!(
            fit_measured(100., 100., 120., 1, 0, 120., KEEP_LINES, 0.),
            1
        );
        assert_eq!(fit_measured(100., 100., 0., 0, 0, 0., 0, 0.), 0);
    }

    #[test]
    fn avoid_leaving_a_single_line_on_either_page() {
        assert_eq!(fit_lines(20., 100., 20., 5, WIDOW_CONTROL, 0.), 0);
        assert_eq!(fit_lines(80., 100., 20., 5, WIDOW_CONTROL, 0.), 3);
        assert_eq!(fit_lines(40., 100., 20., 3, WIDOW_CONTROL, 0.), 0);
        assert_eq!(fit_lines(40., 100., 20., 4, WIDOW_CONTROL, 0.), 2);
    }

    #[test]
    fn reserve_space_for_the_following_paragraph() {
        assert_eq!(fit_lines(40., 100., 20., 1, KEEP_NEXT, 25.), 0);
        assert_eq!(fit_lines(45., 100., 20., 1, KEEP_NEXT, 25.), 1);
        assert_eq!(fit_lines(100., 100., 20., 5, KEEP_NEXT, 25.), 4);
        assert_eq!(
            fit_lines(100., 100., 20., 5, KEEP_NEXT | WIDOW_CONTROL, 25.),
            3
        );
    }

    #[test]
    fn full_pages_always_advance_even_if_the_constraints_conflict() {
        for flags in 0..8 {
            for lines in 1..16 {
                for height in [0., 12., 35., 80.] {
                    let count = fit_lines(height, height, 20., lines, flags, 50.);
                    assert!((1..=lines).contains(&count));
                }
            }
        }
    }

    #[test]
    fn table_rows_account_for_repeated_headers() {
        assert_eq!(fit_rows(60., 100., 60., 20.), 1);
        assert_eq!(fit_rows(60., 100., 80., 20.), 0);
        assert_eq!(fit_rows(60., 100., 81., 20.), 2);
        assert_eq!(fit_rows(100., 100., 120., 0.), 2);
    }

    #[test]
    fn exact_fit_then_wrap_and_paginate() {
        reset(100., 40.);
        paragraph(20., 10.);
        assert_eq!(place(60.), 10.);
        assert_eq!(place(30.), 70.);
        assert_eq!(place(50.), 0.);
        assert_eq!(top(), 20.);
        place(51.);
        assert_eq!(page(), 1);
        assert_eq!(top(), 0.);
        page_break();
        assert_eq!(page(), 2);
        assert_eq!(place(40.), 0.);
    }

    #[test]
    fn spacing_can_move_a_paragraph_to_the_next_page_without_losing_indent() {
        reset(80., 50.);
        spacing(5.);
        paragraph(20., 0.);
        assert_eq!(top(), 5.);
        newline();
        spacing(6.);
        paragraph(20., 10.);
        assert_eq!(page(), 1);
        assert_eq!(place(60.), 10.);
        assert_eq!(top(), 0.);
    }

    #[test]
    fn oversized_lines_advance_once_per_wrap() {
        reset(50., 10.);
        paragraph(20., 0.);
        place(55.);
        assert_eq!(page(), 0);
        place(15.);
        assert_eq!(page(), 1);
        assert_eq!(place(35.), 15.);
        assert_eq!(page(), 1);
    }
}
