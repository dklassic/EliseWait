package tw.elisewait.app

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import tw.elisewait.core.*
import java.io.ByteArrayOutputStream
import java.net.URL
import javax.net.ssl.HttpsURLConnection

@Composable
internal fun NamedJunction(area: String, city: String, district: String, streets: List<String>, language: String, open: (String)->Unit) {
    fun t(zh: String,en: String)=if(language=="en")en else zh
    val context=LocalContext.current
    var attempt by remember(area,district,streets){mutableIntStateOf(0)}
    var failed by remember(area,district,streets){mutableStateOf(false)}
    var running by remember(area,district,streets){mutableStateOf(false)}
    var point by remember(area,district,streets){mutableStateOf<Coordinates?>(null)}
    LaunchedEffect(attempt,area,district,streets) {
        if(attempt==0)return@LaunchedEffect
        running=true;failed=false;point=null
        try {
            point=withContext(Dispatchers.IO) {
                val boundaries=BoundaryIndex.open(context.assets.open("sorting/boundaries.json").use{it.readBytes()})
                val resolver=JunctionLookup.start(area,city,district,streets)
                while(true) {
                    ensureActive()
                    val next=resolver.nextUrl()?:break
                    val connection=URL(next).openConnection() as HttpsURLConnection
                    try {
                        connection.instanceFollowRedirects=false;connection.connectTimeout=10000;connection.readTimeout=10000
                        require(connection.responseCode==200 && connection.contentLengthLong<=2_097_152)
                        val body=connection.inputStream.use{input->
                            val output=ByteArrayOutputStream()
                            val buffer=ByteArray(16384)
                            while(true){ensureActive();val read=input.read(buffer);if(read<0)break;require(output.size()+read<=2_097_152);output.write(buffer,0,read)}
                            output.toByteArray()
                        }
                        resolver.accept(body,boundaries)
                    } finally {connection.disconnect()}
                }
                resolver.point()
            }
        } catch(cancelled:CancellationException){throw cancelled} catch(_:Exception){failed=true}
        finally {running=false}
    }
    Column {
        TextButton(onClick={attempt++},enabled=!running){Text(t("查詢路口位置","Locate the named intersection"))}
        if(running)CircularProgressIndicator()
        if(failed)Text(t("無法查詢路口，可重試。","The intersection lookup failed. Try again."))
        else if(point!=null) {
            val found=point!!
            Text(streets.joinToString(" × "))
            TextButton(onClick={open("https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${found.lat},${found.lon}")}){Text(t("步行至路口","Walk to the intersection"))}
            PickupMap(emptyList(),Modifier.fillMaxWidth().height(220.dp),onBounds={},onSelect={},language=language,initialCenter=found,pin=found)
            TextButton(onClick={open("https://data.gov.tw/dataset/167920")}){Text(t("國土測繪中心路口資料","NLSC intersection data"))}
        } else if(!running&&attempt>0)Text(t("無法確認唯一的路口位置。","A unique intersection could not be confirmed."))
    }
}
