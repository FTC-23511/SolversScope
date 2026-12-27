// Copyright (c) 2021-2026 Littleton Robotics
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

export enum Distribution {
  Solvers,
  WPILib,
  Lite,
  LiteDS
}

// @ts-ignore
export const DISTRIBUTION: Distribution = Distribution.__distribution__;
export const IS_LITE: boolean = DISTRIBUTION === Distribution.Lite || DISTRIBUTION === Distribution.LiteDS;
export const LITE_VERSION: string = "__version__"; // Only use for Lite since we can't check if the app is packaged
/** The version of this code. After an update it is newer than app.getVersion(), which is the installer's. */
export const CODE_VERSION: string = "__version__";
export const BUILD_DATE: string = "__build_date__";
export const COPYRIGHT: string = "__copyright__";
