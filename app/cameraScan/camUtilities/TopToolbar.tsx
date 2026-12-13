import { Animated, View } from "react-native"
import FocusSlider, { FocusAfState } from "./FocusSlider"
import { useRef, useState } from "react"
import { Button, Icon } from "react-native-paper"

type TopToolbarProps = {
  setFocusDepth: (n:number)=>void
  minFocusDistance: number,
  onShow?: ()=>void,
  onHide?: ()=>void
  focusButtonRef?: React.RefObject<any>
  /** Ancho mínimo del botón "Enfocar" (para igualarlo con otros botones de la barra). */
  buttonMinWidth?: number
  /** Informa el ancho natural del botón "Enfocar". */
  onButtonLayout?: (width: number) => void
  /** Distancia (dioptrías) a mostrar en el slider cuando se bloquea el autoenfoque. */
  focusValue?: number
  afState: FocusAfState
  onLockPress: ()=>void
}

export default function TopToolbar(props: TopToolbarProps){
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const [showing,setShowing] = useState(false);
  
  const fadeInFn = ()=>{
    props.onShow?.();
    setShowing(true);
    Animated.timing(fadeAnim, {
      toValue: -150,
      duration: 200,
      useNativeDriver: true,
    }).start();
  }

  const fadeOutFn = ()=>{
    props.onHide?.();
    setShowing(false);
    Animated.timing(fadeAnim, {
      toValue: 20,
      duration: 300,
      useNativeDriver: true,
    }).start();
  }

  return <>
      <Animated.View style={[{position:"absolute",bottom:120, right:-140},{transform: [{ translateX: fadeAnim }]}]}>
        <FocusSlider 
          setFocusDepth={props.setFocusDepth} 
          height={290} 
          minFocusDistance={props.minFocusDistance}
          value={props.focusValue}
          afState={props.afState}
          onLockPress={props.onLockPress}/>
      </Animated.View>
    <View ref={props.focusButtonRef} collapsable={false} style={{position:"absolute",right:16,bottom:30}}
      onLayout={e => props.onButtonLayout?.(e.nativeEvent.layout.width)}>
      <Button 
        icon={()=><Icon source="ruler" size={28} color={showing ? "rgb(240, 240, 240)" : "rgb(87, 87, 87)"}/>}
        mode="contained"
        labelStyle={{fontSize:16}}
        textColor={showing ? "rgb(240, 240, 240)" : "rgb(87, 87, 87)"}
        buttonColor={!showing ? "rgb(255, 255, 255)" : "rgb(87, 87, 87)"}
        onPress={showing ? fadeOutFn : fadeInFn}
        style={{ 
                        borderRadius: 45,
                        alignItems: 'center',
                        borderWidth: 3, // Border thickness
                        borderColor: '#6a6a6a90', // Border color
                        minWidth: props.buttonMinWidth,
                 }}>
        Enfocar
      </Button>
    </View>
  </> 
}