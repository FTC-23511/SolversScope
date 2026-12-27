## ROBOT construction rules overview: what the R rules cover
The R rules say which parts and materials are legal on a ROBOT and how they may be used. A ROBOT is an electromechanical machine built by an FTC team for the current game. It needs every basic system to take part: power, communications, control and driving around the FIELD.
- The rules aim for safety, reliability, fairness, a sensible design challenge, professional standards and good competition.
- Energy sources and actuation (batteries, motors, servos and their controllers) must come from a fixed list. That gives every team the same options and lets INSPECTORS check parts quickly.
- These rules are about how the ROBOT is built and inspected. What happens during a MATCH, including penalties, is in Section 11, the G rules. The R rules do not list their own penalties.

(Manual section 12, page 119)

## Definitions: COMPONENT and MECHANISM
- COMPONENT: a part at its simplest level. You can't take it apart without damaging or destroying it, or changing what it basically does.
- MECHANISM: several COMPONENTS assembled to do a particular job on the ROBOT. It can be taken apart into its COMPONENTS and put back together with no damage.

ROBOTS are made of COMPONENTS and MECHANISMS. A bigger group that handles a whole game challenge is a MAJOR MECHANISM, defined in R101.

(Manual section 12, page 119)

## Definition: what is a COTS (Commercial-Off-The-Shelf) item?
A COTS item is a standard, non-custom part that any team can commonly buy from a VENDOR. It must be unaltered and unmodified, except that software may be installed or changed. A discontinued part still counts as COTS if it works the same as when the VENDOR delivered it.
Examples:
- You buy 2 identical panels and drill lightening holes in one. The untouched one is COTS; the drilled one is a FABRICATED ITEM.
- A local shop makes a copy of a drive module from public blueprints. That copy is not COTS, because the shop doesn't normally stock it.
- Published design drawings count as COTS "raw material", but a gearbox you make from them is a FABRICATED ITEM.
- Adding labels that do nothing functional keeps a part COTS. Adding mounting holes for a specific device makes it a FABRICATED ITEM.
- A discontinued COTS gearbox may be used if it is functionally equivalent to its original condition.

(Manual section 12, pages 119-120)

## Definition: what is a FABRICATED ITEM?
Once someone makes or changes a COMPONENT or MECHANISM, partly or fully, to get it into the form the ROBOT will use, it is a FABRICATED ITEM. Cutting, machining, casting, heat treating, painting, coating, building and modifying all count.

Some things are neither COTS nor FABRICATED ITEMS, usually raw materials. Example: a 20 ft (~610 cm) length of aluminum cut into 5 ft (~152 cm) pieces just for storage or transport. It is no longer as the VENDOR delivered it, so it isn't COTS, but the cuts didn't move it toward its final shape on the ROBOT, so it isn't a FABRICATED ITEM either.

(Manual section 12, page 121)

## Definition: what counts as a legal VENDOR?
A VENDOR is a legitimate business that sells COTS items and meets all of these:
- A: it has a US Federal Tax Identification number, or the equivalent government registration or license in its own country.
- B: no FIRST team or group of teams wholly owns it. People may belong to both, but the team's and the company's business must be fully separable.
- C: it should have enough stock or production to ship general (not FIRST-unique) products promptly. Delays from unusually high demand or supply chain trouble are excused. A company that is both a VENDOR and a fabricator may be excused from this for its custom work.
- D: it sells to all FTC teams, not just a limited number of them.

Example for C: a VENDOR that cuts and welds belting into a custom tread is making a FABRICATED ITEM, so taking 2 weeks is fine. Plain belting from shelf stock (COTS) would need to ship within 5 business days.

(Manual section 12, page 120)

## Why the VENDOR rules exist, and choosing a VENDOR
The VENDOR definition is meant to be as inclusive as possible while stopping made-up organizations from supplying special products to only a few teams to get around cost accounting rules. Teams should have a wide choice of real sources, at good prices and service.

The build season is short, so a VENDOR must be able to deliver in good time, especially for FIRST-unique items. Good distribution matters too: events may be far from home, and being able to get replacement parts locally is often critical when something breaks.

(Manual section 12, pages 120-121)

## How do I prove a part is legal, or ask if a part is legal?
Where a rule sets limits on a part (such as motors, servos, current limits or COTS electronics), a team may be asked at inspection for documentation showing it is legal, for example by pointing to the rule in the manual.

If you aren't sure about a part, email customerservice@firstinspires.org for an official ruling. Use the same address to ask for alternate parts or devices to be approved for future FTC seasons.

(Manual section 12, page 121)

## R101: Your own team must build the ROBOT and its MAJOR MECHANISMS
The FTC team that registered for the event and will use the ROBOT, in MATCHES or for judged awards, must build the ROBOT and its MAJOR MECHANISMS.
- MAJOR MECHANISM means parts (COMPONENTS, MECHANISMS or both) that work together on at least 1 game challenge: moving the ROBOT, handling SCORING ELEMENTS, handling FIELD elements, or doing a scorable task without another ROBOT's help.
- Usually not MAJOR MECHANISMS, so not covered by this rule: a gearbox assembly, a part that is only a piece of a MAJOR MECHANISM, and COTS items.
- Help from other teams is still fine: making parts, supporting the build, writing software, strategy, or contributing COMPONENTS or MECHANISMS.
- The purpose: the ROBOT should reflect the current members' experience, not be a complete solution from an outside group or company. See also R301 and R303.

FTC is a high-contact competition. The rules try to limit deliberate damage, but ROBOT contact is allowed and expected, so build a sturdy ROBOT.

(Manual section 12.1, pages 121-122)

## R102: STARTING CONFIGURATION size limit is an 18 inch cube
STARTING CONFIGURATION is the physical shape the ROBOT is in when it starts a MATCH.
- The whole ROBOT must fit inside 18 in wide by 18 in long by 18 in high (45.70 cm each way).
- Every part of the ROBOT must be completely stationary.
- Pre-loaded SCORING ELEMENTS are allowed to stick out past the starting size.
- If you swap interchangeable MECHANISMS (section 3.3, MATCH Eligibility Rules), be ready to show that every configuration meets this rule and R105.

For the size limit after the MATCH starts, see R105.

(Manual section 12.1, page 122)

## R103: The ROBOT must hold its own STARTING CONFIGURATION
In STARTING CONFIGURATION the ROBOT must support itself fully. It must not push on the sides or top of the sizing tool. It can do this with either or both of:
- A: mechanical means while powered off.
- B: initializing an OpMode that moves servos and motors to a stationary position. The OpMode may keep controlling them to hold that position.

Tips from the manual:
- The ROBOT might have to hold for several minutes at inspection or before a MATCH, so avoid overheating, for example don't stall motors against a hard stop.
- Be extra careful running a ROBOT during inspection, and tell the INSPECTOR that it is live.

(Manual section 12.1, page 122)

## R104: Is there a ROBOT weight limit? No
There is no explicit weight limit for FTC ROBOTS in BIOBUZZ.

Teams should still think about what a heavy ROBOT affects, including FIELD TILE damage, battery use, transporting the ROBOT and overall performance.

(Manual section 12.1, page 122)

## R105: Expansion limit: 18 by 24 by 29 inches after the MATCH starts, and stay in one piece
Once the MATCH has started, the ROBOT may grow past its STARTING CONFIGURATION, with these limits:
- A: at all times, fully expanded, it must stay inside a volume 18 in (45.70 cm) by 24 in (61.0 cm) by 29 in (73.65 cm) tall.
- B: the limit must be physical. Software limits do not count.
- C: no designs that drop or release COMPONENTS on purpose.

The 29 in is always height, measured straight up from the FIELD surface. The 18 by 24 in dimensions are the footprint seen from above.

G416 enforces this during a MATCH: VERBAL WARNING, and a MAJOR FOUL per instance if STRATEGIC.

(Manual section 12.1, page 123; G416 on pages 111-112)

## R105: How the expansion limit is measured and inspected
- The ROBOT is measured in a stable position it would use in normal play, with all its wheels touching the TILES. A slight tilt from FIELD interactions isn't a violation if the ROBOT would be within the volume once it is stable again.
- Be ready to show INSPECTORS that no configuration goes outside the volume. You must show the maximum mechanical extensions at inspection.
- If a mechanism can mechanically reach past the limit, that is a violation even if software stops it earlier (Figure 12-3).

(Manual section 12.1, page 124)

## R105: Can my ROBOT extend out of both sides or on a pivot?
The 18 by 24 by 29 in expansion limit applies to these designs as follows:
- One MECHANISM that can come out of either side: allowed if the overall size at maximum mechanical extension stays within the limit in each direction (Figure 12-4).
- Several MECHANISMS that are not mechanically linked and can come out of both sides at once: measured with all of them fully out together. Allowed if that is within the horizontal limit, not allowed if it is over (Figure 12-5).
- An arm or extension that rotates horizontally on a pivot: allowed if the overall size stays within the limit at every point of its travel (Figure 12-6). The figure draws the sizing box turned along with the arm.

(Manual section 12.1, pages 124-125)

## R201: Don't build a ROBOT that damages or makes a mess in the ARENA
The ROBOT must not risk making a mess or be a hazard to anything in the ARENA. The goal is to avoid damage, cleanup and MATCH delays.
- Normal wear on SCORING ELEMENTS, like scratches or marks, is expected. Gouging them, tearing pieces off, or marking them routinely and repeatedly breaks this rule and G406.
- Damage risks include: traction devices known to damage the TILE floor, exposed sharp edges or points, and abrasive surfaces that scratch things rubbing across them.
- Mess risks include: too much lubricant that may drip or spin off; any poorly secured COMPONENT that could be released on the FIELD, including loose ballast (sand, coffee beans, kitty litter, glitter, ball bearings); liquid or gel materials; tire sealant; and other lubricants, including graphite powder.

These lists are examples, not complete.

(Manual section 12.2, pages 125-126)

## R202: ROBOT and OPERATOR CONSOLE must be safe and fair
Parts of the ROBOT and OPERATOR CONSOLE can't contain hazardous materials, create a danger, or get in the way of other ROBOTS or FIELD STAFF. Examples that may break the rule:
- A: shields, curtains or similar meant only to block a DRIVE TEAM member's view
- B: sounds loud enough to distract, or that imitate MATCH sounds
- C: anything meant to interfere with another ROBOT's sensors (vision, acoustic range finders, sonar, infrared), including images on your ROBOT that use or closely copy 36h11 AprilTags
- D: flammable gases, or devices that make flames or pyrotechnics
- E: hazardous materials such as liquid mercury or lead
- G: animal based materials
- H: devices designed to damage or flip other ROBOTS
- I: unnecessary entanglement risks
- K: anything else against the spirit of safe and fair play

Lights (items F and J) are covered in the next R202 section.

(Manual section 12.2, page 126)

## R202: Are bright or flashing lights allowed on a ROBOT?
Lights fall under the R202 safety and fair play rule:
- High intensity lights on the ROBOT should be on only briefly, while targeting, and may get extra scrutiny.
- Decorative or functional lights that flash faster than 5Hz will get extra scrutiny.

In both cases the Head REFEREE and/or the LRI may ask the team to disable or modify the lights.

(Manual section 12.2, page 126)

## R203: The ROBOT must come off the FIELD quickly without power
- Design the ROBOT so it can be removed from the FIELD quickly with no power.
- With the ROBOT powered off, it must be possible to take SCORING ELEMENTS out of the ROBOT and to free the ROBOT from FIELD elements.
- Some events may let teams use ROBOT power during FIELD reset, such as driving to the edge of the FIELD, but the ROBOT should be designed not to need that.

(Manual section 12.2, page 127)

## R204: No grabbing the floor or using suction for downforce
A ROBOT may not use any MECHANISM designed to increase its downforce by either:
- grabbing FIELD surfaces, or
- using generated airflow to suck itself down.

For other limits on air devices, see R801.

(Manual section 12.2, page 127)

## R301: COTS MECHANISMS are allowed, but not ready-made game solutions
COTS MAJOR MECHANISMS built specifically to complete a game task are prohibited. Two exceptions:
- A: COTS drive CHASSIS, as long as none of its parts breaks another rule.
- B: COTS MAJOR MECHANISMS made as part of the official FTC StarterBots.

COTS parts are there to help teams design and build their own MECHANISMS, not to be bought as complete solutions. A vendor selling "build to print" manufacturing of a public, purpose-built solution goes against the spirit of the rule.

(Manual section 12.3, page 127)

## R302: You may modify COTS parts and raw materials
Allowed raw materials and legal COTS parts may be modified, for example drilled, cut or painted, as long as no other rule is broken.

Raw materials are unfinished building stock, including but not limited to:
- sheet stock
- extruded shapes
- metals, plastic, rubber and wood
- magnets

Motors, servos and control electronics have stricter limits on changes: see R504 and R706.

(Manual section 12.3, page 127)

## R303: COTS parts may only have a single degree of freedom (DoF)
A COTS COMPONENT or MECHANISM may not have more than one degree of mechanical freedom.
- Allowed single DoF examples: linear slide kit, linear actuator kit, single speed (non-shifting) gearbox, pulley, turntable, lead screw, single DoF gripper.
- Allowed exceptions: ratcheting devices (wrenches, bearings, etc.); holonomic wheels (omni or mecanum); dead-wheel odometry kits; items that transfer motion between misaligned COMPONENTS (universal joints, flexible shaft couplers and similar); items that join structures at variable angles (ball joint linkages, rod ends and similar).
- Highly specialized single COMPONENTS that only exist to be assembled into a multi-DoF COTS item are also not allowed.

(Manual section 12.3, pages 127-128)

## R303: How to tell if a COTS mechanism is single DoF (mecanum, odometry, grippers)
General test: if knowing the position and orientation of one COMPONENT, such as the input, lets you generally predict those of every other COMPONENT, it is a single degree of freedom.
- Mecanum drivetrain: 4 independent single DoF drive modules on a shared structure. Still treated as single DoF, since the wheels' own DoF is ignored.
- Dead wheel odometry module: usually 2 DoF (the wheel, plus a spring that adds a rotating or vertical motion), but specifically allowed.
- Simple gripper claw: single DoF by and large, whether 1 actuator moves 2 jaws or 2 actuators each move their own jaw.
- Gripper with extra actuators that twist or bend it, like a wrist: extra DoF, so prohibited as a COTS MECHANISM.

(Manual section 12.3, page 128)

## R304: Can we reuse code, designs and parts from past years? Yes
ROBOT software, designs and FABRICATED ITEMS made before Kickoff are allowed. Custom work can be reused from year to year.

(Manual section 12.3, page 128)

## R305: Don't build the ROBOT out of SCORING ELEMENTS
You may not use this season's SCORING ELEMENTS, or replicas of them, as part of the ROBOT's construction.

(Manual section 12.3, page 128)

## What is a ROBOT SIGN?
A ROBOT SIGN is a required assembly attached to the ROBOT. Every ROBOT needs at least 2 of them, in separate places (R401). It shows FIELD STAFF both the team number and the ALLIANCE color. The sign rules are written to make ROBOTS easy to identify, keep signs easy to make, and keep them consistent.

FIRST offers a downloadable template in US Letter and A4 sizes. The sign rules are R401 (how many, where, size), R402 (ALLIANCE color) and R403 (team number).

(Manual section 12.4, page 129)

## R401: How many ROBOT SIGNS does a ROBOT need? At least 2: placement and size
Put ROBOT SIGNS in at least 2 separate places on the ROBOT, on opposite or adjacent surfaces, at least 90 degrees apart. Any surface FIELD STAFF can see may be used, including the top.

Each sign must be:
- A: made of robust material
- B: at least 6.5 in (16.5 cm) wide
- C: at least 2.5 in (6.4 cm) tall
- D: supported by the ROBOT's structure or frame

The aim is that FIELD STAFF can easily see the signs from at least 12 ft (3.65 m) away before, during and after the MATCH. Signs should survive MATCH play. There is no exact definition of robust enough; make a good faith effort with what you have.

(Manual section 12.4, page 129)

## R402: ROBOT SIGNS must show your ALLIANCE color
Each ROBOT SIGN needs a solid, opaque red or blue rectangle of at least 6.5 in by 2.5 in (16.50 cm by 6.35 cm), matching the ALLIANCE assigned in the MATCH schedule. Other shapes, like an oval, work only if a full rectangle of that size fits inside the color (Figure 12-8).

The only other visible markings allowed on an installed sign:
- A: the team number required by R403
- B: a little hook-and-loop tape, some hard fasteners, or something equivalent
- C: narrow areas of other colors at corners, folds or cutouts
- D: narrow template markings on the background

E: the sign can't be powered or depend on power to light up or reveal the ALLIANCE color. Reversible or configurable signs must not let FIELD STAFF see the opposite ALLIANCE color, except where this rule allows it.

(Manual section 12.4, page 130)

## R403: Team number on the ROBOT SIGN: size, color and direction
The team number must be:
- A: solid, opaque, white Arabic numerals (like 1, 2, 3, 4), about 2.25 in (5.70 cm) tall
- B: surrounded by at least about 0.25 in (0.60 cm) of background
- C: not stacked vertically
- D: made of robust materials
- E: not powered, and not dependent on power to light up or show

Figure 12-10 examples for team 1355:
- Upright digits side by side on a horizontal sign: OK.
- That same whole sign turned on its side: still OK.
- Digits each turned sideways along a horizontal sign: not OK.
- Upright digits stacked one above another on a vertical sign: not OK.

Numbers visible only through edge-lit engraved plastic and LED display numbers are prohibited examples.

(Manual section 12.4, pages 130-131)

## R403: What if we don't have legal ROBOT SIGNS at an event? Are decorations OK?
- If your ROBOT SIGNS aren't completely legal and the event has no color printer or other way to make a legal one, the Head REFEREE may approve a substitute for that event.
- If materials are limited at the event, substitute signs may simply be handwritten on plain paper.
- Team numbers should survive MATCH play. There is no exact standard; make a good faith effort.
- Small decorations and gaps in the numbers are fine as long as the number is readable from 12 ft (3.65 m) away and recognizable at a quick glance.

(Manual section 12.4, page 131)

## R501: Legal motors list
Only these motors are allowed (Table 12-1), with part numbers:
- AndyMark NeveRest 12V DC: am-3104, am-3104b
- AndyMark NeveRest Hex 12V DC: am-3104c
- goBILDA Yellow Jacket 520x Series 12V DC: 5201-0002-0026, etc. (5201, 5202, 5203 and 5204 series)
- goBILDA 5000 Series 12V DC: 5000-0002-4008, etc.
- Modern Robotics / MATRIX 12V DC: 5000-0002-0001 (discontinued)
- NFR Products Yuksel 12V DC: NFR-600-100-000
- REV Robotics HD Hex 12V DC: REV-41-1291
- REV Robotics Core Hex 12V DC: REV-41-1300
- Studica Robotics Maverick 12V DC: 75001
- SWYFT Robotics SWYFT Spike Motor: SR-MOTOR-DC-01
- TETRIX MAX 12V DC: 739530, 39530 (discontinued)
- TETRIX MAX TorqueNADO 12V DC: W44260
- WATTOS Stingray 12V DC: WDM12

The maximum number of motors is 8 (R503).

(Manual section 12.5, page 132)

## R501: Gearboxes and motors inside phones or sensors
- Legal gearmotors are often labeled as a whole assembly. You may use the motor with or without its supplied gearbox, and with any other compatible gearbox.
- Vibration and autofocus motors that came inside COTS computing devices, like a phone's rumble motor, are allowed only as part of that device. They can't be removed or repurposed.
- Motors built into a COTS sensor, like LIDAR or scanning sonar, are allowed if the device isn't modified except to help mount it.
- Neither of these two kinds counts toward the 8 motor limit in R503.
- More motors may be added to the legal list in later manual updates.

(Manual section 12.5, page 132)

## R502: Which servos are legal? Power and stall current limits
Servo limits at 6V (Table 12-2):
- Servo: mechanical output power at most 8 watts AND stall current at most 4 amps. Both are required.
- Linear servo: stall current at most 1 amp. No output power limit applies.

Output power is estimated as 0.25 x stall torque (N-m) x no load speed (rad/s), using the manufacturer's 6V data. If the maker gives no 6V specs, specs for a voltage above 6V may be used. Stall current is the most the device could draw at that voltage, ignoring any adjustable software limit in the servo.

Servos must be compatible with the power regulation device they are used with (R505). Extra position outputs, like 4th wire position feedback, are allowed.

(Manual section 12.5, page 133)

## R502: Example legal servos and proving a servo is legal
Example servos in the manual's table (others can be legal too):
- AndyMark High-Torque Servos (am-4954)
- Axon MAX+ Servo (Axon MAX+)
- DSSERVO 35KG Coreless (DS3235MG)
- FEETECH Digital Servo (FT5335M-FB)
- goBILDA Dual Mode Servo (2000-0025-0003)
- REV Robotics Smart Servo (REV-41-1097)
- Studica Multi-Mode Smart Servo (75002)

Example linear servos:
- Actuonix Micro Linear Servo (P8-100-252-12-R)
- Hitec Linear Servo (HLS12-3050-6V)
- Studica Linear Servo RC Actuator (75014)

FIRST's Inspection Quick Reference document lists pre-approved servos. For any other servo, the team must be able to show documentation of its specs. FIRST also has an online calculator for checking output power.

(Manual section 12.5, page 133)

## R502: What voltage do servos get, 5V or 6V?
Make sure the device powering a servo gives a voltage within the servo's operating range.
- 5V to servos: REV Control Hub and REV Expansion Hub.
- 6V to servos: goBILDA Servo Power Injector, REV Servo Power Module, Studica Servo Power Block and REV Servo Hub.

Nearly all servos work at 6V. One rated for 6-8.4 V DC, for example, may not work properly on only 5V.

(Manual section 12.5, page 133)

## R503: How many motors and servos can a ROBOT have? 8 motors and 8 servos
A ROBOT may have at most 8 motors and 8 servos from the legal lists in R501 and R502.
- The count covers all MECHANISMS in all configurations. If you swap MECHANISMS at one event, add up every motor and servo across all configurations; the total must still be within the limit.
- Motors built into COTS computing devices or COTS sensors, as described in R501, don't count.

(Manual section 12.5, page 134; exceptions from page 132)

## R504: Don't modify motors or servos, with some exceptions
The built-in mechanical and electrical system of a motor or servo must not be changed. Allowed:
- A: modifying mounting brackets and the output shaft or interface (including pinion gears) to connect the motor to the ROBOT and the part it moves
- B: trimming electrical leads, adding connectors or splices to more wiring (per R609), and replacing purely electrical enclosures with functionally equivalent ones
- C: servo changes the manufacturer specifies, such as setting soft limits or converting to continuous rotation
- D: labels for purpose, wiring, performance and so on, if they don't cover the markings that identify the device
- E: insulation on electrical terminals
- F: repairs that leave the original performance and specs unchanged
- G: maintenance the manufacturer recommends

(Manual section 12.5, page 134)

## R505: Approved motor controllers, hubs and servo power devices
Actuator control signals must come from an approved power regulating device. The exceptions are servos, fans, and the motors inside sensors or COTS computing devices that R501 allows. The only approved devices for actuators, with load limits (Table 12-3):
- goBILDA 6V Servo Power Injector (3125-0001-0001): 2 servos per port
- REV Control Hub or Expansion Hub (REV-31-1153 / REV-31-1595), motor ports: 2 motors per port
- REV Control Hub or Expansion Hub, servo ports: 2 servos per port
- REV Servo Power Module (REV-11-1144): 2 servos per port
- REV Robotics Servo Hub (REV-11-1855): 2 servos per port
- REV SPARKmini (REV-31-1230): 2 motors per device
- Studica Servo Power Block (75005): 2 servos per port

How each must be powered is in R608.

(Manual section 12.5, page 134)

## R506: No relays, electromagnets or solenoids
Electrical solenoid actuators, relays, electromagnets and related systems may not be used for actuation. Relays and electromagnets are also prohibited for any other use.

(Manual section 12.5, page 135)

## R601: Legal main batteries: exactly one 12V NiMH battery
A ROBOT must have exactly 1 approved 12V NiMH main battery. It is the only legal energy source for the control system and actuation. The only legal packs (Table 12-4):
- AndyMark Flat Pack Battery DC 12V: am-5290
- goBILDA 12V NiMH Nested Battery: 3100-0012-0020
- Matrix 12V 3000mAh NiMH: 14-0014 (may be labeled "Modern Robotics")
- REV 12V Slim Battery: REV-31-1302
- Studica 12V 3000mAh NiMH: 70025
- TETRIX MAX 12V 3000mAh NiMH: W39057 (formerly 739023)
- WATTOS 12V Battery: WT-NMH1230

Similar batteries from other makers are not legal at FTC events. Other batteries are only for self-contained devices, under R602.

(Manual section 12.6, page 135)

## R601: Can I change the battery's fuse or connector?
The main battery must stay as the manufacturer made it, except:
- A: the fuse may be replaced with an equivalent COTS in-line 20A ATM mini blade fuse. (The manual points to R610 for installation. Fuse use is covered in R604.)
- B: the connectors may be replaced with other popular ones, for example XT30 or Anderson Powerpole, or another type with a similar power rating.

(Manual section 12.6, page 135)

## R602: USB battery packs and other extra batteries
Other batteries are allowed only for self-contained peripheral devices and LEDs:
- COTS USB battery packs of 100Wh or less (27,000mAh at 3.7V), with a maximum output per port of 5V/5A, or 12V/5A using USB-PD
- batteries built into self-contained devices, such as a GoPro-style camera

Conditions:
- A: they must not power any ROBOT actuator.
- B: they must not be used by any device that gets control signals from the ROBOT control system, so USB packs must stay electrically isolated from the ROBOT's power systems. The only exceptions to B are powered USB hubs and ROBOT CONTROLLER smartphones.

If a REV Control Hub or Expansion Hub sends signals to a device, that device must run on the main ROBOT battery.

(Manual section 12.6, pages 135-136)

## R603: Main power switch: legal switches and where to put it
All battery power going to the power regulating devices must pass through one main power switch, no more and no fewer (except what R602 allows).
- A: legal switches (Table 12-5): AndyMark FTC Power Switch w/ Bracket (am-4969); goBILDA Floodgate Power Switch (3103-0005-0001); REV Switch Cable and Bracket (REV-31-1387); Studica On/Off Power Switch Kit (70182); TETRIX R/C Switch Kit (W39129); WATTOS Power Switch Kit (WTS-SW1220).
- B: the team must be able to reach it, clear of pinch hazards and fast-moving parts.
- C: secondary switches may be used on the 12V line after the main switch.

No exact location is required, and it may sit behind a removable panel. Protect it from ROBOT-to-ROBOT contact so it isn't damaged or switched by accident.

(Manual section 12.6, page 136)

## R604: Use fuses correctly and don't modify them
Use fuses as the device manufacturer directs. To gain an advantage, teams may not:
- modify a fuse
- swap in a fuse with a higher trip point
- swap in a self-resetting fuse

(Manual section 12.6, page 136)

## R605: Don't use the ROBOT frame as a wire; grounding strap rules
All wiring and electrical devices must be electrically isolated from the frame, and the frame must not carry current. Grounding the control electronics to the frame is allowed only if all of these are true:
- A: the strap or cable is one of these (Table 12-6): AndyMark Resistive Grounding Strap (am-4648a), REV Resistive Grounding Strap (REV-31-1269), Swyft Grounding Cable (SR-Ground-01).
- B: one end goes straight to an XT30 connector on a fully COTS COMPONENT, and the resistive terminal goes straight to the ROBOT frame.
- C: nothing on the ROBOT is designed to electrically ground the frame to the FIELD.

FIRST's ROBOT Wiring Guide explains how to install the strap.

(Manual section 12.6, pages 136-137)

## R606: Electronics must be visible for inspection
- A: it must be possible to make all power regulating devices (R505), their wiring and all fuses visible for inspection.
- B: the ROBOT CONTROLLER must be mounted so its diagnostic lights, or its screen if it has one, can be seen for inspection.

They don't have to be visible in STARTING CONFIGURATION or during a MATCH, as long as the team can expose them at inspection if needed. Keeping the diagnostic lights visible during MATCH play is strongly encouraged: if they are hidden, FIELD STAFF may not be able to fully help you.

(Manual section 12.6, page 137)

## R607: CUSTOM CIRCUITS: 5V limit except for LEDs
A CUSTOM CIRCUIT is any active electrical item that isn't an actuator (R501) or a power regulation device (R505).
- It may not output regulated voltage above 5V, unless it is used only to power LEDs.
- It may pass unregulated battery voltage straight through.

R612 also stops CUSTOM CIRCUITS from altering the main power and control paths.

(Manual section 12.6, page 137)

## R608: How each hub and servo power device must be powered
Power regulating devices (R505) must be powered as the manufacturer instructs, only from the ROBOT main battery, and only through these inputs (Table 12-7):
- goBILDA 6V Servo Power Injector (3125-0001-0001): its XT30 connectors
- REV Control Hub / REV Expansion Hub (REV-31-1153 / REV-31-1595): their XT30 connectors
- REV Servo Power Module (REV-11-1144): its screw terminals
- REV Robotics Servo Hub (REV-11-1855): its power terminals
- REV SPARKmini (REV-31-1230): its Power input
- Studica Servo Power Block (75005): its JST-VH power connector

(Manual section 12.6, pages 137-138)

## R609: Minimum wire size (AWG) for each circuit
Use insulated wire at least this big (Table 12-8):
- 18 AWG (19 SWG or 1 mm2): 12V main battery power, motor power unless listed below, and circuits with an 11-20A fuse.
- 22 AWG (22 SWG or 0.5 mm2): motor power for TETRIX MAX 12V DC motors and REV Robotics Core Hex (printed as REV-14-1300 here, REV-41-1300 in R501), PWM / servo wires, LEDs (5V or 12V), and circuits with a fuse of 10A or less.
- 28 AWG (29 SWG or 0.08 mm2): signal circuits, meaning they draw at most 1A continuous from a source that can't deliver more than 1A. Examples: I2C, DIO, analog, encoder and RS485.

Wires that came attached to legal COTS devices, or that the manufacturer includes or sells, are legal by default and exempt. Several thin wires in parallel do not count as one bigger wire. Use wire with its size printed on it if you can; otherwise be ready to prove the size, for example with samples and evidence.

(Manual section 12.6, pages 138-139)

## R610: Wire colors for 12V and 5V power
Wires of the 12V main power bus and the +5V auxiliary bus must be color-coded along their whole length:
- A: positive (+12VDC, +5V Aux): red, yellow, white, brown, or black with a stripe
- B: negative (common/GND): black or blue

This doesn't apply to other wires, such as motor wiring, encoder and sensor signal wires, servo cables and extensions, or wires the manufacturer attached to a legal device.

(Manual section 12.6, page 139)

## R611: How to power a powered USB hub
A powered USB hub on the ROBOT may only get power from one of these:
- A: an approved COTS USB battery pack (R602)
- B: the 5V auxiliary power port on the REV Expansion Hub or REV Control Hub

(Manual section 12.6, page 139)

## R612: Don't alter critical power and control paths
CUSTOM CIRCUITS must not directly change the power or control paths between:
- A: the battery and the main power switch
- B: the main power switch and a power regulating device
- C: any two power regulating devices
- D: power regulating devices and actuators

Moving electrical connections on these paths, such as sliding contacts or slip rings, must be unmodified COTS items. Homemade ones are prohibited.

Altering a path includes using a boost (step-up) or buck (step-down) converter, or otherwise turning the battery's naturally varying voltage into a constant one. Devices that change actuator signals or power, other than those in R505, are prohibited; the goBILDA Servo Travel Tuner is an example.

Homemade monitoring circuits are fine if they barely affect the power paths: high impedance for voltage, low impedance for current.

(Manual section 12.6, page 139)

## R613: Don't mix power between ports or hubs
When using power from a power regulation device (R505):
- A: a sensor, encoder or other device takes its power only from the device it is connected to, not from an outside source like a custom circuit or a second hub.
- B: a port's power may only feed what is plugged into that exact port. Don't cross-wire to other ports or join several ports into one power line.
- C: 6V from approved servo power modules or injectors may only power servos.
- D: the +5V Aux port on a REV hub may power devices that aren't connected to other power regulation devices, except by USB.

(Manual section 12.6, pages 139-140)

## R701: Legal ROBOT CONTROLLER: one Control Hub or phone, plus one Expansion Hub
Exactly 1 programmable ROBOT CONTROLLER controls the ROBOT, and it is the only source of control for the actuators. It must be either:
- A: a REV Control Hub (REV-31-1595), or
- B: an Android smartphone connected to a REV Expansion Hub (REV-31-1153).

C: with either option, the ROBOT may have at most one additional REV Expansion Hub (REV-31-1153).

Only the REV Control Hub is officially supported, because Android varies between phone makers and updates. Teams using anything else must test it themselves. Keep all control system software up to date; FIRST has a Firmware Update Page with the latest versions.

(Manual section 12.7, page 140)

## R702: Coprocessors: don't change their software (Limelight 3A is the exception)
Teams may not modify the software on coprocessors. Binary firmware updates from the manufacturer may be installed as the manufacturer directs.

Exception: a programmable vision coprocessor may be reprogrammed if the FTC SDK supports it natively. The table of supported ones (Table 12-9) has just one: the Limelight Vision Limelight 3A (part LL_3A).

(Manual section 12.7, page 140)

## R702: Is my sensor or camera allowed? Allowed and banned devices
Allowed, without changing their software:
- Adafruit BNO055 orientation sensor (IMU)
- SparkFun Optical Tracking Odometry Sensor. SparkFun publishes its source code, but teams may not modify it; SparkFun's firmware updates are fine.
- Digital Chicken Labs OctoQuad FTC Edition (8-channel encoder/PWM interface). Only the manufacturer's binary updates are allowed.
- Optical flow sensors
- DFRobot HuskyLens and Charmed Labs Pixy2, which can be configured but not programmed

Allowed and reprogrammable: Limelight 3A.

Prohibited programmable vision coprocessors, as examples: OpenMV Cam, Luxonis OAK-1 and Limelight 3G.

(Manual section 12.7, pages 140-141)

## R703: A phone used as ROBOT CONTROLLER must use USB to the Expansion Hub
An Android smartphone used as the ROBOT CONTROLLER must connect through its built-in USB port to a REV Expansion Hub. Any mix of USB cables (including OTG cables) and USB hubs (powered or unpowered, with or without built-in OTG) may be used in between.

(Manual section 12.7, page 141)

## R704: Wi-Fi and wireless rules for ROBOTS
Use Wi-Fi fairly and without interfering with other teams or the ARENA.
- A: no wireless communication to, from or inside the ROBOT except through the official tools provided.
- B: don't interfere with ROBOT networks. Signals may come only from the ROBOT CONTROLLER, or the DRIVER STATION using the ROBOT CONTROLLER's Wi-Fi. No other device may try to connect to, interfere with or alter that network.
- C: disconnect programming laptops and every device other than the DRIVER STATION from that Wi-Fi during MATCH play.
- D: limit data streaming (see the next R704 section).
- E: an event may assign Wi-Fi bands or channels. If event staff ask, you must use the assigned one that day.

(Manual section 12.7, pages 141-142)

## R704: Can we use FTC Dashboard, Panels or video streaming at competition?
No. R704.D limits data sent over the ROBOT CONTROLLER Wi-Fi network:
- The only streaming allowed is telemetry, debugging data and robot control data, sent through the FTC Driver Station Application.
- Extra logging or streaming services are prohibited, for example FTC Dashboard, FTControl Panels and other third party tools or plugins.
- Continuous video streaming is not allowed.

(Manual section 12.7, page 141)

## R705: Naming the ROBOT CONTROLLER and DRIVER STATION
Name the ROBOT CONTROLLER, DRIVER STATION and any spares with your team number:
- A: ROBOT CONTROLLER: team number then -RC, like 12345-RC
- B: DRIVER STATION: team number then -DS, like 12345-DS
- C: spares may add a letter between them, like 12345-A-DS or 12345-B-DS

FIRST's DRIVER STATION Instructions and ROBOT CONTROLLER Instructions explain how to change the names.

(Manual section 12.7, page 142)

## R706: What changes are allowed to hubs, switches, fuses and batteries?
Don't tamper with, modify or adjust the DRIVER STATION device and software, Android ROBOT CONTROLLER, power switches, power regulation devices, fuses or batteries. That includes drilling, cutting, machining, rewiring, taking apart, painting or swapping in custom enclosures. Allowed:
- A: connecting wires at the standard connection points
- B: fasteners or adhesives to mount devices or secure cables
- C: thermal interface material for heat
- D: labels that don't cover the product's identifying markings
- E: moving jumpers or switches per the manual
- F: manufacturer firmware updates
- G: cutting, stripping or adding connectors to the built-in wires of motor controllers and batteries
- H: repairs, except to batteries, if performance and specs stay identical
- I: insulation on exposed conductors
- J: tape against debris
- K: modifying or replacing power switch mounting brackets

(Manual section 12.7, page 142)

## R706: Repairing a Control Hub or other control device
Repairs to core control devices are allowed, except to batteries, but the result must be functionally equivalent to the original.
- "Repairs" that change the connector type, alter the device's footprint or add mechanical improvements are prohibited.
- Repairs are at the team's own risk. Assume they end any warranty or return option.
- Diagnosing and repairing these parts can be difficult.

(Manual section 12.7, page 142)

## R707: What can be plugged into USB on the ROBOT?
Only these may connect to the ROBOT control system by USB:
- A: webcams and optical vision sensors allowed by R708
- B: a USB hub or USB switch
- C: a REV Expansion Hub

(Manual section 12.7, page 143)

## R708: Which USB cameras are legal?
Only vision devices with a single image sensor that the ROBOT CONTROLLER app natively supports may connect by USB. Stereoscopic cameras are not allowed. Legal devices include:
- A: all UVC compatible USB webcams, such as the Logitech C270. Only the UVC stream or data may be used, not any other interface or data from the webcam.
- B: vision coprocessors allowed by R702.

To ask for another USB vision device to be supported in a future season, or to offer sample drivers, email customerservice@firstinspires.org with the subject "USB Vision Future Support Request", your contact details for follow-up, and details of the device.

(Manual section 12.7, page 143)

## R709: Can we put a GoPro on the ROBOT? Yes
Self-contained video recorders, such as a GoPro, are allowed if:
- the video is only for non-functional viewing after the MATCH, and
- the device's wireless is turned off.

(Manual section 12.7, page 143)

## R710: Lasers only as low-energy, invisible sensors
A laser is allowed only if it meets all three:
- A: it is part of a sensor
- B: it is rated IEC/EN 60825-1 "Class I" or IEC/EN 62471 "Exempt"
- C: it uses the non-visible spectrum

(Manual section 12.7, page 143)

## R711: Android settings: Wi-Fi password, Airplane Mode, Bluetooth
Set up the ROBOT CONTROLLER and DRIVER STATION Android devices (smartphones, REV Control Hub, REV Driver Hub) like this:
- A: REV Control Hub: change the Wi-Fi password from the default.
- B: smartphones: turn on Airplane Mode.
- C: ROBOT CONTROLLER and DRIVER STATION: Wi-Fi on, Bluetooth off.
- D: DRIVER STATION: forget every saved Wi-Fi connection and Wi-Fi Direct Group except the ROBOT CONTROLLER's Wi-Fi.

(Manual section 12.7, page 143)

## R801: No pneumatics, blowers or vacuums
- A: the only air systems allowed are sealed COTS closed-air ones that the maker pre-charged, like gas springs, gas shocks and dampers.
- B: no stored pressure COMPONENTS that are actuated by something like a solenoid and/or can change their stable state.
- C: the ROBOT may not generate pressure or vacuum.
- D: no user-adjustable gas storage, except air-filled (pneumatic) COTS wheels.
- E: no device that creates high-speed airflow, except cooling fans built into COTS computing devices. A fan meant to move SCORING ELEMENTS is a prohibited example.

So pneumatic actuators, compressors, pressure or vacuum storage, vacuum generators and air blowers are out. High-speed flywheels or rollers that handle SCORING ELEMENTS don't count as airflow devices on their own.

(Manual section 12.8, page 144)

## R901: Legal DRIVER STATION devices
The OPERATOR CONSOLE may have only one approved Android DRIVER STATION device connected and powered on. It must be one of:
- A: a REV Driver Hub (REV-31-1596)
- B: any Android device, with or without USB cables (including OTG cables) and USB hubs (powered or unpowered, with or without built-in OTG) for connecting one or more gamepads

Only the REV Driver Hub is officially supported. Teams using another device, such as a phone, must test it themselves. A spare DRIVER STATION may be kept in the OPERATOR CONSOLE as long as only one is connected and powered on at a time.

(Manual section 12.9, page 144)

## R902: The DRIVER STATION touch screen must be visible and usable
The OPERATOR CONSOLE is the set of COMPONENTS and MECHANISMS the DRIVE TEAM uses to send commands to the ROBOT.
- The DRIVER STATION's touch screen must be accessible.
- The screen must be positioned so it can be seen clearly at inspection and during a MATCH.
- The touch screen must work without extra aids such as a mouse.

(Manual section 12.9, page 145)

## R903: OPERATOR CONSOLE size limit
The OPERATOR CONSOLE, including power sources such as power banks, must fit within 3 ft wide by 1 ft 6 in deep by 2 ft tall (91.4 cm by 45.7 cm by 61.0 cm). Items the DRIVERS hold or wear during the MATCH don't count.
- There is no hard weight limit, but one over 20 lbs (~9 kg) will get extra scrutiny.
- A spare external USB hub is fine if only one USB hub is connected at a time.
- The rule lets teams use a container to store, organize and carry the DRIVER STATION and its electronics. It isn't meant to allow something that works as a ROBOT cart or replaces the stand or table the competition provides.
- For safety and fair play limits on the OPERATOR CONSOLE, see R202 (the manual's note here points to R203).

(Manual section 12.9, page 145)

## R904: No wireless gamepads or Bluetooth on the OPERATOR CONSOLE
During a MATCH, the only wireless link allowed to, from or within the OPERATOR CONSOLE is the one between the ROBOT CONTROLLER app on the ROBOT and the DRIVER STATION app on the DRIVER STATION device.

Prohibited examples: active wireless network cards, wireless gamepads and Bluetooth devices.

(Manual section 12.9, page 145)
