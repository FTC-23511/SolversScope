// Copyright (c) 2021-2026 Littleton Robotics
// http://github.com/Mechanical-Advantage
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

import { BuiltIn3dFields } from "../../shared/AdvantageScopeAssets";
import { SourceListItemState, SourceListOptionValueConfig, SourceListState } from "../../shared/SourceListConfig";
import { IS_LITE } from "../../shared/buildConstants";
import {
  APRIL_TAG_16H5_COUNT,
  APRIL_TAG_36H11_COUNT,
  AnnotatedPose3d,
  ModuleVelocity,
  grabHeatmapData,
  grabModuleVelocities,
  grabPosesAuto,
  rotationSequenceToQuaternion
} from "../../shared/geometry";
import { MechanismState, getMechanismState, mergeMechanismStates } from "../../shared/log/LogMechanismState";
import { getOrDefault } from "../../shared/log/LogUtil";
import LoggableType from "../../shared/log/LoggableType";
import { ALLIANCE_KEYS, DRIVER_STATION_KEYS, getDriverStation, getIsRedAlliance } from "../../shared/log/RobotState";
import { Field3dRendererCommand, Field3dRendererCommand_AnyObj } from "../../shared/renderers/Field3dRenderer";
import { clampValue, createUUID } from "../../shared/util";
import { extractMergePrefix } from "../../shared/log/LogKeyUtils";
import { getLiveScore } from "../liveScore";
import SourceList from "../SourceList";
import Field3dController_Config from "./Field3dController_Config";
import TabController, { setupKeyboardControls } from "./TabController";

export default class Field3dController implements TabController {
  UUID = createUUID();

  private XR_BUTTON: HTMLButtonElement;
  private FIELD_SELECT: HTMLSelectElement;
  private FIELD_MODE_SELECT: HTMLSelectElement;
  private THEME_SELECT: HTMLSelectElement;

  private sourceList: SourceList;
  private lastCoordinateSystemAlert: "none" | "frc" | "ftc" = "none";

  constructor(root: HTMLElement) {
    this.sourceList = new SourceList(
      root.getElementsByClassName("field-3d-sources")[0] as HTMLElement,
      Field3dController_Config,
      []
    );
    let settings = root.getElementsByClassName("field-3d-settings")[0] as HTMLElement;
    this.XR_BUTTON = settings.getElementsByClassName("xr-button")[0] as HTMLButtonElement;
    this.FIELD_SELECT = settings.getElementsByClassName("field-select")[0] as HTMLSelectElement;
    this.FIELD_MODE_SELECT = settings.getElementsByClassName("field-mode-select")[0] as HTMLSelectElement;
    this.THEME_SELECT = settings.getElementsByClassName("theme-select")[0] as HTMLSelectElement;

    if (this.FIELD_MODE_SELECT && window.preferences) {
      this.FIELD_MODE_SELECT.value = window.preferences.field3dModeAc;
      this.FIELD_MODE_SELECT.addEventListener("change", () => {
        let newMode = this.FIELD_MODE_SELECT.value as "cinematic" | "standard" | "low-power";
        if (window.preferences) {
          window.preferences.field3dModeAc = newMode;
          window.sendMainMessage("update-preferences", { field3dModeAc: newMode });
        }
      });
    }

    if (this.THEME_SELECT && window.preferences) {
      this.THEME_SELECT.value = window.preferences.theme;
      this.THEME_SELECT.addEventListener("change", () => {
        let newTheme = this.THEME_SELECT.value as "light" | "dark" | "system";
        if (window.preferences) {
          window.preferences.theme = newTheme;
          window.sendMainMessage("update-preferences", { theme: newTheme });
        }
      });
    }

    // Set up XR button
    if (IS_LITE) {
      Array.from(settings.getElementsByClassName("xr-control")).forEach((element) => {
        let htmlElement = element as HTMLElement;
        htmlElement.parentElement?.removeChild(htmlElement);
      });
    }
    setupKeyboardControls(this.XR_BUTTON);
    this.XR_BUTTON.addEventListener("click", () => {
      window.sendMainMessage("open-xr", this.UUID);
    });

    // Set up game select
    this.FIELD_SELECT.addEventListener("change", () => {
      let isFTC = [...(window.assets === null ? [] : window.assets.field3ds), ...BuiltIn3dFields].find(
        (game) => game.id === this.FIELD_SELECT.value
      )?.isFTC;
      if (isFTC !== undefined) {
        if (window.preferences) window.preferences.prefersFTC = isFTC;
        window.sendMainMessage("update-preferences", { prefersFTC: isFTC });
      }
      this.updateFieldDependentControls();
    });
    this.updateFieldOptions();
    this.updateRobotOptions();
  }

  /** Sets whether XR streamling is currently active for this tab. */
  setXRActive(active: boolean) {
    if (active) {
      this.XR_BUTTON.classList.add("active");
    } else {
      this.XR_BUTTON.classList.remove("active");
    }
  }

  /** Updates field select with the latest options. */
  private updateFieldOptions() {
    let value = this.FIELD_SELECT.value;
    let frcGroup = this.FIELD_SELECT.firstElementChild as HTMLElement;
    let ftcGroup = this.FIELD_SELECT.lastElementChild as HTMLElement;
    while (frcGroup.firstChild) {
      frcGroup.removeChild(frcGroup.firstChild);
    }
    while (ftcGroup.firstChild) {
      ftcGroup.removeChild(ftcGroup.firstChild);
    }
    let options: string[] = [];
    if (window.assets !== null) {
      [...window.assets.field3ds, ...BuiltIn3dFields].forEach((field) => {
        let option = document.createElement("option");
        option.innerText = field.name;
        option.value = field.id;
        options.push(field.id);
        (field.isFTC ? ftcGroup : frcGroup).appendChild(option);
      });
    }
    if (options.includes(value)) {
      this.FIELD_SELECT.value = value;
    } else {
      this.selectDefaultField();
    }
    this.updateFieldDependentControls();
  }

  /** Selects the default field based on whether the user prefers FTC. */
  private selectDefaultField() {
    let prefersFTC = window.preferences?.prefersFTC ?? true; // SolversScope is FTC-first
    let primaryGroup = prefersFTC
      ? (this.FIELD_SELECT.lastElementChild as HTMLElement)
      : (this.FIELD_SELECT.firstElementChild as HTMLElement);
    let secondaryGroup = prefersFTC
      ? (this.FIELD_SELECT.firstElementChild as HTMLElement)
      : (this.FIELD_SELECT.lastElementChild as HTMLElement);

    if (primaryGroup.children.length > 0) {
      this.FIELD_SELECT.value = newestSeasonOption(primaryGroup).value;
    } else if (secondaryGroup.children.length > 0) {
      this.FIELD_SELECT.value = newestSeasonOption(secondaryGroup).value;
    } else {
      this.FIELD_SELECT.selectedIndex = 0;
    }
  }

  /** Updates source list with the latest robot models. */
  private updateRobotOptions() {
    if (window.assets === null) return;
    let fieldConfig = [...window.assets.field3ds, ...BuiltIn3dFields].find(
      (game) => game.id === this.FIELD_SELECT.value
    );
    let isFTC = fieldConfig !== undefined && fieldConfig.isFTC;
    let robotList: string[] = [];
    if (window.assets !== null) {
      robotList = window.assets.robots.filter((robot) => robot.isFTC === isFTC).map((robot) => robot.name);
    }
    if (robotList.length === 0) {
      robotList.push("KitBot");
    }
    // SolversScope: keep models a source already uses even if they are not loaded (yet). Otherwise the
    // source list swaps in the first robot for good, e.g. the robot CAD drawn at each sim HIVE's pose
    // when the HIVE models (user assets) are missing or load late. A missing model just draws nothing.
    // Installed models of the other program (FRC/FTC) are still swapped, as before.
    const installed = new Set(window.assets.robots.map((robot) => robot.name));
    this.sourceList.getState().forEach((item) => {
      const model = item.options.model;
      if (
        (item.type === "robot" || item.type === "ghost") &&
        model !== undefined &&
        !installed.has(model) &&
        !robotList.includes(model)
      ) {
        robotList.push(model);
      }
    });
    let sourceListValues: SourceListOptionValueConfig[] = robotList.map((name) => {
      return { key: name, display: name };
    });
    this.sourceList.setOptionValues("robot", "model", sourceListValues);
    this.sourceList.setOptionValues("ghost", "model", sourceListValues);
  }

  /** Updates the robots, source button, and other options based on the selected value. */
  private updateFieldDependentControls() {
    if (window.assets === null) return;
    let fieldConfig = [...window.assets.field3ds, ...BuiltIn3dFields].find(
      (game) => game.id === this.FIELD_SELECT.value
    );

    // Update game piece options
    let gamePieces: string[] = [];
    if (fieldConfig !== undefined) {
      gamePieces = fieldConfig.gamePieces.map((x) => x.name);
    }
    if (gamePieces.length === 0) {
      gamePieces.push("None");
    }
    let sourceListValues: SourceListOptionValueConfig[] = gamePieces.map((name) => {
      return { key: name, display: name };
    });
    this.sourceList.setOptionValues("gamePiece", "variant", sourceListValues);

    // Update AprilTag variants
    let aprilTagVariants: { key: string; display: string }[] = fieldConfig?.isFTC
      ? [
          { key: "36h11-2in", display: "2 in" },
          { key: "36h11-3in", display: "3 in" },
          { key: "36h11-3.25in", display: "3.25 in" },
          { key: "36h11-4in", display: "4 in" },
          { key: "36h11-5in", display: "5 in" },
          { key: "36h11-6.5in", display: "6.5 in" }
        ]
      : [
          { key: "36h11-6.5in", display: "36h11" },
          { key: "16h5-6in", display: "16h5" }
        ];
    this.sourceList.setOptionValues("aprilTag", "variant", aprilTagVariants);

    this.updateRobotOptions();
  }

  saveState(): unknown {
    return {
      sources: this.sourceList.getState(),
      game: this.FIELD_SELECT.value
    };
  }

  restoreState(state: unknown): void {
    if (typeof state !== "object" || state === null) return;

    this.updateFieldOptions();
    if ("sources" in state) {
      this.sourceList.setState(state.sources as SourceListState);
    }
    if ("game" in state && typeof state.game === "string") {
      this.FIELD_SELECT.value = state.game;
      if (this.FIELD_SELECT.value === "") {
        this.selectDefaultField();
      }
    }
    this.updateFieldDependentControls();
  }

  refresh(): void {
    this.sourceList.refresh();
  }

  newAssets(): void {
    this.updateFieldOptions();
    this.updateRobotOptions();
  }

  getActiveFields(): string[] {
    return [...this.sourceList.getActiveFields(), ...ALLIANCE_KEYS, ...DRIVER_STATION_KEYS];
  }

  showTimeline(): boolean {
    return true;
  }

  /** Log keys of every displayed source (and its children), for building a cinematic replay. */
  getReplayKeys(): string[] {
    return this.sourceList.getState(true).map((source) => source.logKey);
  }

  /** Builds the render command. `timeOverride` is for cinematic replay, which supplies its own clock. */
  getCommand(timeOverride?: number): Field3dRendererCommand {
    // Get timestamp
    let time = timeOverride !== undefined ? timeOverride : window.selection.getRenderTime();

    // Get field data
    let fieldData = [...(window.assets === null ? [] : window.assets.field3ds), ...BuiltIn3dFields].find(
      (game) => game.id === this.FIELD_SELECT.value
    );
    let coordinateSystem =
      (window.preferences?.coordinateSystem === "automatic"
        ? fieldData?.coordinateSystem
        : window.preferences?.coordinateSystem) ?? "center-red";
    if (fieldData !== undefined && window.preferences !== null) {
      let currentAlert: "none" | "frc" | "ftc" = "none";
      if (!fieldData.isFTC && fieldData.coordinateSystem !== "center-red") {
        currentAlert = "frc";
      } else if (fieldData.isFTC && fieldData.coordinateSystem === "center-red") {
        currentAlert = "ftc";
      }
      if (currentAlert !== this.lastCoordinateSystemAlert) {
        if (window.preferences.coordinateSystem === "automatic") {
          if (currentAlert === "frc") {
            window.sendMainMessage("frc-coordinate-system-warning");
          } else if (currentAlert === "ftc") {
            window.sendMainMessage("ftc-coordinate-system-warning");
          }
        }
        this.lastCoordinateSystemAlert = currentAlert;
      }
    }

    // Get alliance
    let isRedAlliance = time === null ? false : getIsRedAlliance(window.log, time);

    let objects: Field3dRendererCommand_AnyObj[] = [];
    let cameraOverride: AnnotatedPose3d | null = null;
    let sources = this.sourceList.getState(true);
    for (let i = 0; i < sources.length; i++) {
      let source = sources[i];
      let typeConfig = Field3dController_Config.types.find((typeConfig) => typeConfig.key === source.type);
      if (typeConfig?.childOf !== undefined) continue; // This is a child, don't render

      // Find children
      let children: SourceListItemState[] = [];
      while (
        sources.length > i + 1 &&
        Field3dController_Config.types.find((typeConfig) => typeConfig.key === sources[i + 1].type)?.childOf !==
          undefined
      ) {
        i++;
        children.push(sources[i]);
      }

      // Get pose data
      let isHeatmap = source.type === "heatmap";
      let poses: AnnotatedPose3d[] = [];

      if (!isHeatmap) {
        if (time !== null) {
          poses = grabPosesAuto(window.log, source.logKey, source.logType, time, this.UUID);
        }
      } else {
        let timeRange: "enabled" | "auto" | "teleop" | "teleop-no-endgame" | "full" | "visible" = "enabled";
        if ("timeRange" in source.options) {
          let timeRangeRaw = source.options.timeRange;
          timeRange =
            timeRangeRaw === "enabled" ||
            timeRangeRaw === "auto" ||
            timeRangeRaw === "teleop" ||
            timeRangeRaw === "teleop-no-endgame" ||
            timeRangeRaw === "full" ||
            timeRangeRaw === "visible"
              ? timeRangeRaw
              : "enabled";
        }
        poses = grabHeatmapData(window.log, source.logKey, source.logType, timeRange, this.UUID);
      }

      // Add data from children
      let components: AnnotatedPose3d[] = [];
      let mechanismsXZ: MechanismState[] = [];
      let mechanismsYZ: MechanismState[] = [];
      let visionTargets: AnnotatedPose3d[] = [];
      let swerveModuleVelocities: {
        values: ModuleVelocity[];
        color: string;
      }[] = [];
      if (time !== null) {
        children.forEach((child) => {
          switch (child.type) {
            case "component": {
              // Components are always 3D poses so assume number array format
              components = components.concat(grabPosesAuto(window.log, child.logKey, child.logType, time!, this.UUID));
              break;
            }

            case "mechanism": {
              let state = getMechanismState(window.log, child.logKey, time!);
              if (state !== null) {
                (child.options.plane === "yz" ? mechanismsYZ : mechanismsXZ).push(state);
              }
              break;
            }

            case "rotationOverride":
            case "rotationOverrideLegacy": {
              let numberRotationUnits: "radians" | "degrees" = "radians";
              if ("units" in child.options) {
                numberRotationUnits = child.options.units === "degrees" ? "degrees" : "radians";
              }
              let rotations = grabPosesAuto(
                window.log,
                child.logKey,
                child.logType,
                time!,
                this.UUID,
                numberRotationUnits
              );
              if (rotations.length > 0) {
                poses.forEach((value) => {
                  value.pose.rotation = rotations[0].pose.rotation;
                });
              }
              break;
            }

            case "vision": {
              let newVisionTargets = grabPosesAuto(window.log, child.logKey, child.logType, time!, this.UUID);
              newVisionTargets.forEach((annotatedPose) => {
                annotatedPose.annotation.visionColor = child.options.color;
                annotatedPose.annotation.visionSize = child.options.size;
              });
              visionTargets = visionTargets.concat(newVisionTargets);
              break;
            }

            case "swerveModuleVelocities": {
              let states = grabModuleVelocities(window.log, child.logKey, time!, child.options.arrangement, this.UUID);
              swerveModuleVelocities.push({
                values: states,
                color: child.options.color
              });
              break;
            }

            case "aprilTagIDs": {
              let values: number[] = getOrDefault(
                window.log,
                child.logKey,
                LoggableType.NumberArray,
                time!,
                [],
                this.UUID
              );
              let tagCount =
                typeof source.options.variant === "string" && source.options.variant.startsWith("16h5")
                  ? APRIL_TAG_16H5_COUNT
                  : APRIL_TAG_36H11_COUNT;
              values.forEach((id) => {
                id = clampValue(Math.floor(id), 0, tagCount - 1);
                let index = poses.findIndex((value) => value.annotation.aprilTagId === undefined);
                if (index !== -1) {
                  poses[index].annotation.aprilTagId = id;
                }
              });
              break;
            }
          }
        });
      }
      let mechanismXZ = mechanismsXZ.length === 0 ? null : mergeMechanismStates(mechanismsXZ);
      let mechanismYZ = mechanismsYZ.length === 0 ? null : mergeMechanismStates(mechanismsYZ);
      visionTargets.reverse();
      swerveModuleVelocities.reverse();

      // Add object
      switch (source.type) {
        case "robot":
          objects.push({
            type: "robot",
            model: source.options.model,
            poses: poses,
            components: components,
            mechanisms: {
              xz: mechanismXZ,
              yz: mechanismYZ
            },
            visionTargets: visionTargets,
            swerveModuleVelocities: swerveModuleVelocities
          });
          break;
        case "ghost":
          objects.push({
            type: "ghost",
            color: source.options.color,
            model: source.options.model,
            poses: poses,
            components: components,
            mechanisms: {
              xz: mechanismXZ,
              yz: mechanismYZ
            },
            visionTargets: visionTargets,
            swerveModuleVelocities: swerveModuleVelocities
          });
          break;
        case "gamePiece":
          objects.push({
            type: "gamePiece",
            variant: source.options.variant,
            poses: poses,
            time: time,
            stableIds: source.logKey.endsWith("ById")
          });
          break;
        case "trajectory":
          objects.push({
            type: "trajectory",
            color: source.options.color,
            size: source.options.size,
            poses: poses
          });
          break;
        case "heatmap":
          objects.push({
            type: "heatmap",
            poses: poses
          });
          break;
        case "aprilTag":
          const variantRaw = source.options.variant as string;
          const parts = variantRaw.split("-");
          const family = parts[0] as "36h11" | "16h5";
          const inches = parseFloat(parts[1]);
          objects.push({
            type: "aprilTag",
            poses: poses,
            variant: { family, inches }
          });
          break;
        case "axes":
          objects.push({
            type: "axes",
            poses: poses
          });
          break;
        case "cone":
          let positionRaw = source.options.position;
          let position: "center" | "back" | "front" =
            positionRaw === "center" || positionRaw === "back" || positionRaw === "front" ? positionRaw : "center";
          objects.push({
            type: "cone",
            color: source.options.color,
            position: position,
            poses: poses
          });
          break;
        case "cameraOverride":
          if (cameraOverride === null) {
            cameraOverride = poses[0];
          }
          break;
      }
    }

    // Add built-in AprilTag objects
    if (fieldData !== undefined) {
      new Set(fieldData.aprilTags.map((x) => x.variant)).forEach((variant) => {
        const parts = variant.split("-");
        const family = parts[0] as "36h11" | "16h5";
        const inches = parseFloat(parts[1]);

        objects.push({
          type: "aprilTagBuiltIn",
          poses: fieldData.aprilTags
            .filter((x) => x.variant === variant)
            .map((aprilTag) => {
              let quaternion = rotationSequenceToQuaternion(aprilTag.rotations);
              let annotatedPose: AnnotatedPose3d = {
                pose: {
                  translation: aprilTag.position,
                  rotation: [quaternion.w, quaternion.x, quaternion.y, quaternion.z]
                },
                annotation: {
                  is2DSource: false,
                  aprilTagId: aprilTag.id
                }
              };
              return annotatedPose;
            }),
          variant: { family, inches }
        });
      });
    }

    // Get all robot models
    let allRobotModels: Set<string> = new Set();
    let allSources = this.sourceList.getState();
    allSources.forEach((source) => {
      if (["robot", "ghost"].includes(source.type)) {
        allRobotModels.add(source.options.model);
      }
    });

    return {
      field: this.FIELD_SELECT.value,
      isRedAlliance: isRedAlliance,
      coordinateSystem: coordinateSystem,
      objects: objects,
      cameraOverride: cameraOverride,
      autoDriverStation: getDriverStation(window.log, time!),
      allRobotModels: [...allRobotModels],
      liveScore: this.getLiveScore(sources, time)
    };
  }

  /** Live BioBuzz score for the run this tab shows (found from its robot source's merge prefix). */
  private getLiveScore(sources: SourceListItemState[], time: number | null): Field3dRendererCommand["liveScore"] {
    if (time === null) return null;
    const robot = sources.find((source) => source.type === "robot" && source.logKey.endsWith("Field/Robot"));
    if (robot === undefined) return null;
    return getLiveScore(extractMergePrefix(robot.logKey), time);
  }
}

/**
 * SolversScope: default to the current season's field (e.g. "Field2d_20262027FTCFieldV1" for
 * BIOBUZZ) rather than the generic Evergreen field. Picks the option whose id/name has the latest
 * season year; falls back to the first option.
 */
function newestSeasonOption(group: HTMLElement): HTMLOptionElement {
  const options = Array.from(group.children) as HTMLOptionElement[];
  const season = (o: HTMLOptionElement) => {
    const match = /(20\d{2})[^0-9]?(20\d{2})?/.exec(o.value + " " + o.innerText);
    return match ? Number(match[1]) : -1;
  };
  return options.reduce((best, o) => (season(o) > season(best) ? o : best), options[0]);
}
