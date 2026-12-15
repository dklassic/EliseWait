package tw.elisewait.app

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

private val WebGreen = Color(0xFF155D44)
private val WebInk = Color(0xFF193D30)
private val MastInk = Color(0xFFF2F8DD)

@Composable
internal fun EliseTheme(content: @Composable () -> Unit) {
    val colors = if (isSystemInDarkTheme()) darkColorScheme(
        primary = Color(0xFFA6DBBA), onPrimary = Color(0xFF123B2B),
        primaryContainer = Color(0xFF244B38), onPrimaryContainer = Color(0xFFE0F2DB),
        secondary = Color(0xFFD5E69E), onSecondary = Color(0xFF293613),
        secondaryContainer = Color(0xFF314426), onSecondaryContainer = Color(0xFFE1EFC6),
        background = Color(0xFF141D18), onBackground = Color(0xFFE2EDE0),
        surface = Color(0xFF1A251E), onSurface = Color(0xFFE2EDE0),
        surfaceVariant = Color(0xFF303F33), onSurfaceVariant = Color(0xFFB8CBB9),
        surfaceContainer = Color(0xFF213026), surfaceContainerLow = Color(0xFF1B291F),
        outline = Color(0xFF849789), outlineVariant = Color(0xFF3E5142),
    ) else lightColorScheme(
        primary = WebGreen, onPrimary = Color.White,
        primaryContainer = Color(0xFFE3ECD5), onPrimaryContainer = WebInk,
        secondary = Color(0xFF46673C), onSecondary = Color.White,
        secondaryContainer = Color(0xFFDAED8B), onSecondaryContainer = WebInk,
        background = Color(0xFFFAF9F4), onBackground = WebInk,
        surface = Color(0xFFFFFEFA), onSurface = WebInk,
        surfaceVariant = Color(0xFFE8EDE1), onSurfaceVariant = Color(0xFF55675C),
        surfaceContainer = Color(0xFFF0F4E9), surfaceContainerLow = Color(0xFFF5F6ED),
        outline = Color(0xFF758777), outlineVariant = Color(0xFFD6DCD0),
    )
    val base = Typography()
    val typography = Typography(
        headlineLarge = base.headlineLarge.copy(fontWeight = FontWeight.ExtraBold),
        headlineMedium = base.headlineMedium.copy(fontWeight = FontWeight.Bold),
        titleLarge = base.titleLarge.copy(fontWeight = FontWeight.Bold),
        titleMedium = base.titleMedium.copy(fontWeight = FontWeight.SemiBold),
        labelLarge = base.labelLarge.copy(fontWeight = FontWeight.SemiBold),
    )
    MaterialTheme(colors, typography = typography, shapes = Shapes(
        extraSmall = RoundedCornerShape(6.dp), small = RoundedCornerShape(8.dp),
        medium = RoundedCornerShape(12.dp), large = RoundedCornerShape(16.dp),
    ), content = content)
}

@Composable
internal fun EliseBrand(language: String, onHome: () -> Unit, onLanguage: () -> Unit) {
    Surface(color = MaterialTheme.colorScheme.surface) {
        Column {
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = onHome, shape = MaterialTheme.shapes.small,
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurface),
                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 5.dp),
                    modifier = Modifier.weight(1f)) {
                    Surface(color = WebGreen, contentColor = MastInk, shape = MaterialTheme.shapes.small) {
                        Icon(painterResource(R.drawable.waste_recycling), null, Modifier.size(34.dp).padding(6.dp))
                    }
                    Spacer(Modifier.width(8.dp))
                    Column(Modifier.weight(1f)) {
                        Text("愛麗絲，小等一下！", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                        Text("Elise, Wait!", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
                    }
                }
                OutlinedButton(onClick = onLanguage, shape = MaterialTheme.shapes.small,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                    modifier = Modifier.testTag("switch-language")) {
                    Text(if (language == "en") "繁中" else "English")
                }
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        }
    }
}

@Composable
internal fun EliseNavigation(content: @Composable RowScope.() -> Unit) {
    Surface(color = MaterialTheme.colorScheme.surface) {
        Column {
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Row(Modifier.fillMaxWidth().selectableGroup(), content = content)
        }
    }
}

@Composable
internal fun RowScope.EliseTab(label: String, icon: ImageVector, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Column(modifier.weight(1f).heightIn(min = 56.dp).selectable(selected, role = Role.Tab, onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally) {
        HorizontalDivider(thickness = 2.dp, color = if (selected) colors.primary else Color.Transparent)
        Column(Modifier.weight(1f, fill = false).padding(vertical = 5.dp), horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center) {
            val color = if (selected) colors.primary else colors.onSurfaceVariant
            Icon(icon, null, Modifier.size(20.dp), tint = color)
            Text(label, color = color, style = MaterialTheme.typography.labelSmall,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        }
    }
}

@Composable
internal fun PaperPanel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Surface(modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant), color = MaterialTheme.colorScheme.surface) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(5.dp), content = content)
    }
}
