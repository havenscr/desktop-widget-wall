/*
  ========================================================================
  WIDGET WALL DESKTOP - Tauri Backend Entry Point
  SPDX-License-Identifier: MIT
  ========================================================================
*/

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    widget_wall_desktop::run();
}
