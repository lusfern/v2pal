import { View } from 'react-native';

import {
  PersonalizationScreen,
  PreferenceOptions,
  personalizationStyles as shared,
} from '@/components/PersonalizationScreen';
import { ReadingPreview } from '@/components/ReadingPreview';
import { SplitLayoutSettings } from '@/components/SplitLayoutSettings';
import { useAppTheme } from '@/theme/ThemeProvider';

export default function ReadingSettingsScreen() {
  const {
    colors,
    viewMode,
    setViewMode,
    showTopicPreview,
    setShowTopicPreview,
    fullWidthImages,
    setFullWidthImages,
    fontSizeMode,
    setFontSizeMode,
  } = useAppTheme();

  const divider = <View style={[shared.divider, { backgroundColor: colors.divider }]} />;

  return (
    <PersonalizationScreen colors={colors}>
      <View style={[shared.card, { backgroundColor: colors.card }]}>
        <PreferenceOptions
          title="列表样式"
          colors={colors}
          options={[
            ['classic', '经典紧凑'],
            ['card', '卡片视图'],
          ]}
          value={viewMode}
          onChange={setViewMode}
        />
        {divider}

        <PreferenceOptions
          title="列表内容"
          colors={colors}
          options={[
            [false, '仅标题'],
            [true, '标题与摘要'],
          ]}
          value={showTopicPreview}
          onChange={setShowTopicPreview}
        />
        {divider}
        <SplitLayoutSettings />

        <PreferenceOptions
          title="图片显示"
          colors={colors}
          options={[
            [false, '默认'],
            [true, '占满宽度'],
          ]}
          value={fullWidthImages}
          onChange={setFullWidthImages}
        />
        {divider}

        <PreferenceOptions
          title="文字大小"
          colors={colors}
          options={[
            ['small', '小'],
            ['standard', '标准'],
            ['large', '大'],
            ['xlarge', '特大'],
          ]}
          value={fontSizeMode}
          onChange={setFontSizeMode}
        />
      </View>
      <ReadingPreview />
    </PersonalizationScreen>
  );
}
