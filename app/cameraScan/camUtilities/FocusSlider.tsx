import { useColorScheme, View } from 'react-native';
import Slider from './Slider';
import { Icon, IconButton } from 'react-native-paper';

const FOCUS_SLIDER_STEPS = 12;
const FOCUS_CURVE_POWER = 0.65;
const FOCUS_MIN = 0.001;

const formatDistance = (diopters: number): string => {
  if (diopters < 0.01) return "∞";
  const meters = 1 / diopters;
  if (meters >= 1) return `≈ ${meters.toFixed(1)} m`;
  return `≈ ${Math.round(meters * 100)} cm`;
};

/**
 * - manual: distancia puesta con el slider.
 * - auto: autoenfoque (tras tocar la pantalla); el candado abierto permite bloquearlo.
 * - locked: distancia del autoenfoque bloqueada.
 */
export type FocusAfState = 'manual' | 'auto' | 'locked';

type FocusSliderProps = {
  height:number,
  setFocusDepth: (n:number)=>void,
  minFocusDistance:number,
  /** Distancia (dioptrías) a mostrar cuando se fija desde fuera del slider. */
  value?: number,
  afState: FocusAfState,
  onLockPress: ()=>void,
}

const FocusSlider = (props:FocusSliderProps) => {
  const colorScheme = useColorScheme();
  const width = 46;
  const iconColor = colorScheme == "light" ? "#000000ff": "#ffffffff";
  const max = props.minFocusDistance;

  return <View style={{width:width, height:"100%", display:"flex"}}>
    <View style={{
        width:"auto",
        height:"auto",
        backgroundColor:(colorScheme == "dark" ? "#4c6f82b0": "#ffffff7a"),
        borderRadius:5,
        display:"flex"
        }}>
      <View style={{width:width-5, height:width-5, marginHorizontal:"auto", marginTop: 5, transform:[{rotate:"0deg"}]}}>
        <Icon
          source="image-filter-hdr"
          color={iconColor}
          size={width-5}/>
      </View>

      <View style={{paddingVertical:15}}>
        <Slider
          width={width}
          height={props.height}
          min={FOCUS_MIN}
          max={max}
          steps={FOCUS_SLIDER_STEPS}
          thumb={{width:24,height:24}}
          valueAt={(t) => FOCUS_MIN + (max - FOCUS_MIN) * Math.pow(t, FOCUS_CURVE_POWER)}
          tAt={(v) => Math.pow(Math.min(Math.max((v - FOCUS_MIN) / (max - FOCUS_MIN), 0), 1), 1 / FOCUS_CURVE_POWER)}
          value={props.value}
          valueLabel={formatDistance}
          onChange={(n)=>{props.setFocusDepth(n)}}/>
      </View>

      <View style={{width:width-5, height:width-5, marginHorizontal:"auto", marginBottom: 5, transform:[{rotate:"0deg"}]}}>
        <Icon
          source="leaf"
          color={iconColor}
          size={width-5}/>
      </View>

      <IconButton
        icon={props.afState === 'locked' ? "lock" : "lock-open-variant"}
        mode={props.afState === 'locked' ? "contained" : undefined}
        iconColor={props.afState === 'locked' ? "rgb(240, 240, 240)" : iconColor}
        containerColor={props.afState === 'locked' ? "rgb(87, 87, 87)" : undefined}
        size={24}
        disabled={props.afState === 'manual'}
        onPress={props.onLockPress}
        accessibilityLabel={props.afState === 'locked' ? "Desbloquear enfoque" : "Bloquear enfoque"}
        style={{marginHorizontal:"auto", marginTop:0, marginBottom:5}}/>
    </View>
  </View>
}

export default FocusSlider
