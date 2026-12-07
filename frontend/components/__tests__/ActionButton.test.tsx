// Copyright (c) 2026 WSO2 LLC. (https://www.wso2.com).
//
// WSO2 LLC. licenses this file to you under the Apache License,
// Version 2.0 (the "License"); you may not use this file except
// in compliance with the License.
// You may obtain a copy of the License at
//
// http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing,
// software distributed under the License is distributed on an
// "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
// KIND, either express or implied.  See the License for the
// specific language governing permissions and limitations
// under the License.
import ActionButton from "@/components/ActionButton";
import React from "react";
import { StyleSheet, Text } from "react-native";
import { act, create, ReactTestRenderer } from "react-test-renderer";

jest.mock("@/hooks/useColorScheme", () => ({ useColorScheme: () => "light" }));

let tree: ReactTestRenderer;
const render = (element: React.ReactElement) => {
  act(() => {
    tree = create(element);
  });
};
const button = () =>
  tree.root.find((node) => node.props.testID === "button" && node.props.accessibilityRole === "button");
const style = () => StyleSheet.flatten(button().props.style);

afterEach(() => act(() => tree?.unmount()));

// The store's Get / Remove pills: none of the opt-in props, so today's look.
describe("ActionButton defaults (store pills)", () => {
  it("Get: fixed size, no font scaling, no hit slop", () => {
    render(<ActionButton testID="button" label="Get" onPress={() => {}} fixedSize />);

    expect(style().minWidth).toBe(84);
    expect(style().paddingHorizontal).toBe(16);
    expect(button().props.hitSlop).toBeUndefined();
    const label = button().findByType(Text);
    expect(label.props.allowFontScaling).toBe(false);
    expect(label.props.maxFontSizeMultiplier).toBeUndefined();
  });

  it("disabled: dimmed", () => {
    render(<ActionButton testID="button" label="Remove" onPress={() => {}} disabled />);

    expect(style().opacity).toBe(0.6);
  });
});

describe("ActionButton opt-in props", () => {
  it("muted: a disabled pill keeps full opacity", () => {
    render(<ActionButton testID="button" label="Expired" onPress={() => {}} disabled muted />);

    expect(button().props.disabled).toBe(true);
    expect(style().opacity).toBeUndefined();
  });

  it("plain wins over fixedSize's minWidth", () => {
    render(<ActionButton testID="button" label="Open" onPress={() => {}} variant="plain" fixedSize />);

    expect(style().minWidth).toBe(0);
    expect(style().paddingHorizontal).toBe(8);
  });

  it("passes font scaling and hit slop through", () => {
    render(
      <ActionButton
        testID="button"
        label="Open"
        onPress={() => {}}
        allowFontScaling
        maxFontSizeMultiplier={1.5}
        hitSlop={{ top: 6, bottom: 6 }}
      />
    );

    expect(button().props.hitSlop).toEqual({ top: 6, bottom: 6 });
    const label = button().findByType(Text);
    expect(label.props.allowFontScaling).toBe(true);
    expect(label.props.maxFontSizeMultiplier).toBe(1.5);
  });
});
