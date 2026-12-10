import RNIonicons from '@react-native-vector-icons/ionicons';
import React from 'react';
import type { ColorValue, StyleProp, TextStyle } from 'react-native';

interface ShimIconProps {
  name: string;
  size?: number;
  color?: ColorValue;
  style?: StyleProp<TextStyle>;
}

function ShimIonicons({ name, size, color, style }: ShimIconProps) {
  return (
    <RNIonicons
      name={name as React.ComponentProps<typeof RNIonicons>['name']}
      size={size}
      color={color}
      style={style}
    />
  );
}

ShimIonicons.font = {} as const;

function ShimMaterialCommunityIcons({ size, color, style }: ShimIconProps) {
  return <RNIonicons name="ellipse-outline" size={size} color={color} style={style} />;
}

ShimMaterialCommunityIcons.font = {} as const;

export const Ionicons = ShimIonicons;
export const MaterialCommunityIcons = ShimMaterialCommunityIcons;
