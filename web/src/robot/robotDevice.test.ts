import { describe, expect, it } from "vitest";
import { advanceOdometry, wheelCm, type RobotProfile } from "./robotDevice";
import { initialPose } from "./robotProgram";

const profile: RobotProfile = {
  track: 20,
  pwm: 30,
  wheels: [{ motor: 2 }, { motor: 1 }],
};

describe("odometria pelos encoders reais", () => {
  it("usa os canais selecionados e a roda de 32 mm para avançar uma volta", () => {
    const pose = advanceOdometry(
      initialPose,
      [0, 0, 0, 0],
      [100, 100, 42, 0],
      profile,
      100,
    );
    expect(pose.x).toBeCloseTo(initialPose.x);
    expect(pose.y).toBeCloseTo(initialPose.y - wheelCm * Math.PI);
    expect(pose.heading).toBe(0);
  });

  it("gira no lugar quando as rodas avançam em sentidos opostos", () => {
    const pose = advanceOdometry(
      initialPose,
      [0, 0, 0, 0],
      [-50, 50, 0, 0],
      profile,
      100,
    );
    expect(pose.x).toBeCloseTo(initialPose.x);
    expect(pose.y).toBeCloseTo(initialPose.y);
    expect(pose.heading).toBeCloseTo((wheelCm * 180) / profile.track);
  });
});

it("faz a média de M1 e M3 à esquerda e M2 e M4 à direita", () => {
  const four: RobotProfile = {
    ...profile,
    wheels: [
      { motor: 1, side: "left" },
      { motor: 2, side: "right" },
      { motor: 3, side: "left" },
      { motor: 4, side: "right" },
    ],
  };
  const pose = advanceOdometry(
    initialPose,
    [0, 0, 0, 0],
    [150, -50, 50, -150],
    four,
    100,
  );
  expect(pose.x).toBe(initialPose.x);
  expect(pose.y).toBe(initialPose.y);
  expect(pose.heading).toBeCloseTo((wheelCm * 360) / four.track);
});
